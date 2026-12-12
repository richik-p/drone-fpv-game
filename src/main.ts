/**
 * Sticktime FPV: the game itself. Owns the frame loop and the screen flow, and
 * connects input -> flight simulation -> lesson logic -> renderer, HUD and sound.
 *
 * Per rendered frame:
 *   1. read the sticks once (Gamepad API or keyboard)
 *   2. advance the simulation in fixed 1 ms ticks to catch up with real time
 *   3. draw the pose the pilot should be seeing now (optionally delayed like a video link)
 */

import './ui/styles.css';
import * as THREE from 'three';
import { MotorAudio } from './audio/motors';
import { CampaignStore, rankFor } from './game/campaign';
import { MissionSession, missionColliders } from './game/mission';
import { Radio, type RadioLine } from './game/radio';
import { buildMissions } from './game/missions';
import type { Assist, DroneLoss, MissionDef, MissionResult, OpsMarker } from './game/missionTypes';
import { loadSettings, safeStorage, saveSettings, type Settings } from './game/settings';
import { TutorialCoach, type CoachState } from './game/tutorial';
import { RunRecorder } from './telemetry/recorder';
import { refly } from './telemetry/refly';
import { blankStateSample, encodeRun, FLAG_ARMED, runSeconds, sampleState, sampleSticks, type Run, type RunKind } from './telemetry/run';
import { BACKEND } from './telemetry/config';
import { browserCompress, browserFamily, makeQueue, NoSuchBoard, pilotName, Uploader, type RunEnding } from './telemetry/upload';
import { enterAs } from './telemetry/gate';
import { ACTS, ASSIST_INFO, missionLoad, missionReach } from './game/missionTypes';
import { LeaderboardScreen, pilotGate, pilotScreen } from './ui/pilot';
import { ReplayScreen } from './ui/replay';
import { InputManager, type InputFrame } from './input/manager';
import { GameView, type FrameState, type ViewMode } from './render/view';
import { ALT_HOLD_DEADBAND, EASY_ANGLE_LIMIT, type FlightMode, type Sticks } from './sim/controller';
import { addSceneryColliders, buildScenery } from './sim/map';
import { QUAD_PRESETS, type QuadParams } from './sim/params';
import { AIRFRAMES, CATALOGUE_VERSION, buildQuad, type AirframeId, type Build, type Loadout, type SlotId } from './sim/parts';
import { bench } from './sim/bench';
import { Workshop, xpForFreeFlight, xpForLesson, xpForOperation, type XpAward } from './game/workshop';
import { rescueSticks } from './game/rescue';
import { WorkshopScreen, xpPanel } from './ui/workshop';
import { Quad } from './sim/quad';
import { EASY_RATES, type RatesProfile } from './sim/rates';
import { FixedStepper } from './sim/stepper';
import { World, type WindConfig } from './sim/world';
import { addLayoutColliders, LESSONS, lessonById, nextLesson, ProgressStore, Session, SPAWN_HEIGHT } from './training';
import type { LessonDef, Vec3 } from './training/types';
import { Hud, MAX_MARKERS, type HudFrame } from './ui/hud';
import { drawMissionMap } from './ui/missionMap';
import { drawRoute, PlanScreen } from './ui/planScreen';
import { CineOverlay } from './ui/cine';
import { endingScene, launchScene, lostCamera, Scene, type Shot } from './game/cutscene';
import { cleanPlan, craftOf, planDef, planRecord, planStats, STOCK_CRAFT, type Craft, type FlightPlan, type PlanRecord, type PlanStats } from './game/plan';
import {
  briefingScreen,
  checklistScreen,
  debriefScreen,
  freeFlightScreen,
  infoScreen,
  missionBriefingScreen,
  missionDebriefScreen,
  missionLabel,
  operationsScreen,
  pauseScreen,
  schoolScreen,
  settingsScreen,
  SetupScreen,
  titleScreen,
  type ControllerStatus,
  pilotChipDetail,
} from './ui/screens';

const TICK = 0.001;
const HISTORY = 96;
const FREE_SPAWN = { x: 0, z: 40, heading: 0 };
const CALM: WindConfig = { speed: 0, heading: 0, gust: 0 };
/** Most the quad will tilt when it levels itself in the self-levelling assist (deg). Easy is gentler. */
const ANGLE_TILT = 50;

const PILOT_KEY = 'sticktime.pilot';

/**
 * A study flight: a pilot the lab has asked to fly the same aircraft as
 * everyone else. Set by opening the game once with `?study=stock` (the link
 * the lab hands out) and kept in the browser; `?study=off` clears it.
 */
const STUDY_KEY = 'sticktime.study';

function loadStudy(store: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }): 'stock' | null {
  try {
    const asked = new URLSearchParams(window.location.search).get('study');
    if (asked === 'stock') store.setItem(STUDY_KEY, 'stock');
    else if (asked === 'off') store.removeItem(STUDY_KEY);
    return store.getItem(STUDY_KEY) === 'stock' ? 'stock' : null;
  } catch {
    return null;
  }
}

function loadPilot(store: { getItem(k: string): string | null }): string | null {
  try {
    const saved = store.getItem(PILOT_KEY);
    return saved ? pilotName(saved) : null;
  } catch {
    return null;
  }
}

function savePilot(store: { setItem(k: string, v: string): void; removeItem(k: string): void }, name: string | null): void {
  try {
    if (name) store.setItem(PILOT_KEY, name);
    else store.removeItem(PILOT_KEY);
  } catch {
    /* storage blocked: the name lasts for this visit */
  }
}

/** A fresh id for a recorded flight. */
function newRunId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* not available in this context: fall through */
  }
  // Good enough to tell runs apart where the browser offers nothing better.
  const hex = (n: number): string => Math.floor(Math.random() * 16 ** n).toString(16).padStart(n, '0');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(6)}${hex(6)}`;
}

/** Throttle command at which this airframe hovers, 0..1 (thrust goes with the square of the command). */
/** The sticks of a drone flying itself back (see game/rescue.ts). */
const RESCUE: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0.5 };
const RESCUE_HIT = { depth: 0, nx: 0, ny: 0, nz: 0 };
const RESCUE_LEAF = { depth: 0, radius: 0, nx: 0, ny: 0, nz: 0, tag: -1 };

function hoverThrottle(p: QuadParams): number {
  const command = Math.sqrt((p.mass * 9.80665) / (p.motors.length * p.maxThrust));
  return Math.max(0.05, Math.min(0.9, (command - p.idle) / (1 - p.idle)));
}

type State = 'scene' | 'plan' | 'menu' | 'ops' | 'school' | 'info' | 'briefing' | 'mbrief' | 'free' | 'flying' | 'paused' | 'debrief' | 'mdebrief' | 'settings' | 'setup' | 'checklist' | 'replay' | 'pilot' | 'leaderboard' | 'workshop' | 'gate';

/** Where the pilot's plans are kept, by operation. */
const PLANS_KEY = 'sticktime.plans.v1';

function loadPlans(store: { getItem(k: string): string | null }): Record<string, Partial<FlightPlan>> {
  try {
    const v = JSON.parse(store.getItem(PLANS_KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, Partial<FlightPlan>>) : {};
  } catch {
    return {};
  }
}

const LOSS_TEXT: Record<DroneLoss, string> = {
  crash: 'Drone lost',
  battery: 'Battery empty. Drone lost',
  jammed: 'Link jammed. Drone lost',
  shotDown: 'Shot down',
  strike: 'Target hit',
};

/** What to say when a crash loses the drone, by what it crashed into. */
const CRASH_LOSS_TEXT: Partial<Record<NonNullable<Quad['crashReason']>, string>> = {
  water: 'Drone lost in the water',
  tree: 'Drone lost in the trees',
};

/** A hit harder than this (m/s) kills the on-board camera outright; a softer crash leaves a broken picture from the wreck. */
const FEED_KILL_IMPACT = 9;

/** The last few poses, one per physics tick, so the view can be drawn smoothly between ticks and with a video delay. */
class PoseHistory {
  private readonly buf = new Float64Array(HISTORY * 7);
  private head = -1;
  private count = 0;

  reset(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.head = -1;
    this.count = 0;
    this.push(pos, quat);
  }

  push(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.head = (this.head + 1) % HISTORY;
    const o = this.head * 7;
    const b = this.buf;
    b[o] = pos.x;
    b[o + 1] = pos.y;
    b[o + 2] = pos.z;
    b[o + 3] = quat.x;
    b[o + 4] = quat.y;
    b[o + 5] = quat.z;
    b[o + 6] = quat.w;
    if (this.count < HISTORY) this.count++;
  }

  /** Pose `ticksAgo` ticks before the newest one (fractional values interpolate). */
  sample(ticksAgo: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion): void {
    const max = this.count - 1;
    const f = Math.max(0, Math.min(max, ticksAgo));
    const k0 = Math.floor(f);
    const k1 = Math.min(max, k0 + 1);
    const t = f - k0;
    const b = this.buf;
    const a = ((this.head - k0 + HISTORY) % HISTORY) * 7;
    const c = ((this.head - k1 + HISTORY) % HISTORY) * 7;
    outPos.set(b[a]! + (b[c]! - b[a]!) * t, b[a + 1]! + (b[c + 1]! - b[a + 1]!) * t, b[a + 2]! + (b[c + 2]! - b[a + 2]!) * t);
    // Neighbouring ticks are a fraction of a degree apart, so a normalised lerp is exact enough.
    const dot = b[a + 3]! * b[c + 3]! + b[a + 4]! * b[c + 4]! + b[a + 5]! * b[c + 5]! + b[a + 6]! * b[c + 6]!;
    const s = dot < 0 ? -t : t;
    outQuat
      .set(b[a + 3]! * (1 - t) + b[c + 3]! * s, b[a + 4]! * (1 - t) + b[c + 4]! * s, b[a + 5]! * (1 - t) + b[c + 5]! * s, b[a + 6]! * (1 - t) + b[c + 6]! * s)
      .normalize();
  }
}

class Game {
  private readonly ui = document.getElementById('ui') as HTMLElement;
  private readonly store = safeStorage();
  private readonly settings: Settings = loadSettings(this.store);
  private readonly input = new InputManager(this.store);
  private readonly progress = new ProgressStore(this.store);
  private readonly audio = new MotorAudio();
  /** The voices on the radio during an operation, what has been done so far (they notice when nothing is), and whether the motors have been started. */
  private radio: Radio | null = null;
  private radioProgress = 0;
  private launched = false;
  /** The pilot's plans, by operation; the plan of the operation being flown, what it was costed at, and how long a sentry has in fact seen the drone. */
  private plans: Record<string, Partial<FlightPlan>> = loadPlans(this.store);
  private plan: FlightPlan | null = null;
  private plannedStats: PlanStats | null = null;
  private planScreen: PlanScreen | null = null;
  private seenSeconds = 0;
  /** The cut scene being played, if one is: before a flight, or after it over the recording. */
  private scene: { kind: 'launch' | 'ending'; scene: Scene; run: Run | null; shot: number } | null = null;
  /** Operations whose launch scene has been shown since the page was opened: a retry goes straight to the pad. */
  private readonly sceneSeen = new Set<string>();
  private readonly cineCam = { pos: { x: 0, y: 0, z: 0 }, look: { x: 0, y: 0, z: 0 }, fov: 46 };
  private cineUi!: CineOverlay;
  private cineZoom = 46;
  /** How the drone being waited for was lost. */
  private lossKind: DroneLoss | null = null;
  private readonly world = new World();
  private readonly scenery = buildScenery(this.world);
  private readonly missions = buildMissions(this.scenery);
  private readonly campaign = new CampaignStore(this.store, this.missions);
  /** Airframes, their levels and the builds saved on them. */
  private readonly workshop = new Workshop(this.store, { operationDone: (id) => this.campaign.get(id).bestStars >= 1 });
  private workshopScreen: WorkshopScreen | null = null;
  /** A build put in by a test hook, flown instead of the bench's whatever is unlocked. */
  private forcedBuild: Build | null = null;
  /** Set for a pilot the lab has pinned to the stock five-inch (see loadStudy). */
  private readonly study = loadStudy(this.store);
  /** The build being flown: null on a reference aircraft (flight school). */
  private build: Build | null = null;
  /** What the last flight earned its airframe, for the screen after it. */
  private lastAward: XpAward | null = null;
  /** What kind of flight is under way, and how long it has spent in the air (s). */
  private flightKind: RunKind | null = null;
  /** Where the free flight under way was started from. */
  private freeFrom: 'workshop' | 'free' = 'free';
  private airborne = 0;
  /** Which way the pilot's station faces: the way the drone was launched (rad, 0 = -Z). */
  private launchHeading = 0;
  private readonly view: GameView;
  private readonly hud: Hud;
  private readonly stepper = new FixedStepper(TICK);
  private readonly history = new PoseHistory();

  private state: State = 'menu';
  private screen: HTMLElement | null = null;
  private setupScreen: SetupScreen | null = null;
  /** Where Settings and Controller setup return to. */
  private returnTo: 'menu' | 'paused' = 'menu';

  // ----- current flight
  private quad: Quad;
  private quadKey = 'freestyle5';
  private viewQuadKey = 'freestyle5';
  private flightActive = false;
  private lesson: LessonDef | null = null;
  private session: Session | null = null;
  /** True when the lesson imposes its own rates, so Settings must not overwrite them. */
  private lessonRates = false;
  private missionDef: MissionDef | null = null;
  private mission: MissionSession | null = null;
  /** When the current drone was lost (game clock), or -1. */
  private lostAt = -1;
  /** The video feed is dead: the drone was destroyed or jammed. */
  private feedLost = false;
  private shake = 0;
  private rankBefore = '';
  private viewMode: ViewMode = 'fpv';
  /** The current flight uses the Easy assist (height hold). */
  private easy = false;
  /** Records the current flight: controls, state and events. */
  private recorder: RunRecorder | null = null;
  /** The name flights are recorded and sent under. Null: nothing is sent anywhere. */
  private callsign: string | null = loadPilot(this.store);
  /** This visit is flown without a name and without recording: the database could not be reached at the gate. Not kept between visits. */
  private unrecorded = false;
  /** Set by the automated checks, which must not send flights: the gate is skipped and nothing is recorded. */
  private readonly noGate = (() => {
    try {
      return this.store.getItem('sticktime.nogate') === '1';
    } catch {
      return false;
    }
  })();
  private readonly uploader = new Uploader(BACKEND, makeQueue(), (url, init) => fetch(url, init), browserCompress, browserFamily(navigator.userAgent));
  /** The current flight has been handed to the uploader. */
  private runSent = false;
  /** The flight was driven by a test hook, not a person: it is never sent. */
  private scripted = false;
  private leaderboard: { screen: LeaderboardScreen; from: 'menu' | 'mdebrief'; task: string; stockOnly: boolean } | null = null;
  /** The sticks as the simulation is given them: rounded to 32 bits, so a recording holds exactly what was flown. */
  private readonly simSticks: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
  /** A recorded flight being played back. */
  private replay: {
    run: Run;
    time: number;
    playing: boolean;
    speed: number;
    from: 'mdebrief' | 'debrief' | 'paused';
    view: 'chase' | 'fpv';
    screen: ReplayScreen;
  } | null = null;
  private readonly replaySample = blankStateSample();
  private readonly replaySticks: Sticks = { roll: 0, pitch: 0, yaw: 0, throttle: 0 };
  private readonly replayProps = [0, 0, 0, 0];
  private readonly replayOmega = [0, 0, 0, 0];
  /** The guided first flight: its coach, while that mission is being flown. */
  private coach: TutorialCoach | null = null;
  private readonly coachState: CoachState = {
    armed: false,
    onGround: true,
    agl: 0,
    holding: true,
    checkpointsDone: 0,
    bearing: null,
    returning: false,
    padDistance: 0,
    lost: false,
    complete: false,
  };
  private readonly pilot = new THREE.Vector3();
  private flightTime = 0;
  private fade = 1;
  private prevArmSwitch = true;
  private switchSeen = false;
  private refusal = '';
  private refusalUntil = 0;
  private wasCrashed = false;
  private crashAt = 0;
  /** Break-up of the picture from a knock or a crash, 0..1, dying away. */
  private glitch = 0;
  /** The crash was hard enough, or wet enough, that the camera sends nothing more after `crashFeedAt`. */
  private crashFeedLost = false;
  private crashFeedAt = 0;
  /** How broken the props look (0..1) and which ones. */
  private damage = 0;
  private damageSeed = 0;
  private lastRustle = -1;
  private finishAt = -1;
  private batteryUsedAtStart = 0;
  private batteryAlarm = 0;
  private occlusion = 0;
  private occlusionCheck = 0;
  private lastGood = '';
  private toast: { text: string; kind: 'good' | 'warn' | 'bad' | 'info' } | null = null;
  private toastUntil = 0;
  private lastHintKey = '';

  // ----- frame loop
  private last = 0;
  private clock = 0;
  private fps = 60;
  private lowFpsTime = 0;
  private menuKey = '';
  private appliedQuality = '';
  private appliedSky = '';
  private readonly ghostPos = new THREE.Vector3();
  private readonly ghostQuat = new THREE.Quaternion();
  private readonly ghost = { pos: this.ghostPos, quat: this.ghostQuat };
  private readonly attractAngles = [0, 0, 0, 0];
  private readonly attractOmega = [1700, 1700, 1700, 1700];
  private readonly euler = new THREE.Euler();
  private readonly proj = { x: 0, y: 0, visible: false };
  private readonly aimDir = new THREE.Vector3();
  private readonly aimPoint = { x: 0, y: 0 };
  private readonly fs: FrameState = {
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    propAngle: this.attractAngles,
    motorOmega: this.attractOmega,
    armed: true,
    time: 0,
    dt: 1 / 60,
    linkNoise: 0,
    fade: 1,
    course: null,
    wind: CALM,
    ghost: null,
    shake: 0,
  };
  private readonly hf: HudFrame = {
    fpv: true,
    aim: null,
    status: '',
    statusKind: 'info',
    volts: 0,
    cellVolts: 0,
    mah: 0,
    timer: 0,
    throttle: 0,
    altitude: 0,
    speed: 0,
    modeText: 'ACRO',
    sticks: this.input.frame.sticks,
    showSticks: true,
    fps: 60,
    lowFps: false,
    task: null,
    countCrashes: true,
    toast: null,
  };

  constructor(canvas: HTMLCanvasElement) {
    addSceneryColliders(this.world, this.scenery);
    const params = QUAD_PRESETS[this.quadKey]!;
    this.quad = new Quad(params);
    this.view = new GameView(canvas, this.world, this.scenery, params, this.settings.quality);
    this.appliedQuality = this.settings.quality;
    this.hud = new Hud(this.ui);
    this.cineUi = new CineOverlay(this.ui);
    this.view.setMode('chase');
    this.applySettings(false);
    this.resize();
    window.addEventListener('resize', () => this.resize());

    // Browsers only allow sound after a click or key press.
    const wake = (): void => {
      if (this.settings.sound) this.audio.start();
    };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    window.addEventListener('blur', () => this.autoPause());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.autoPause();
    });
    window.addEventListener('gamepadconnected', () => (this.menuKey = ''));
    window.addEventListener('gamepaddisconnected', () => {
      this.menuKey = '';
      this.autoPause();
    });

    // The title screen's pilot chip counts the flights still to be sent; keep it true while it is on screen.
    this.uploader.onChange = () => {
      if (this.state !== 'menu' || !this.screen) return;
      const detail = this.screen.querySelector('.chip.pilot small');
      if (detail) detail.textContent = pilotChipDetail(this.callsign, this.uploader.status.waiting);
    };
    // Flights recorded on an earlier visit and not yet sent.
    if (this.callsign) void this.uploader.flush();
    window.addEventListener('online', () => void this.uploader.flush());

    // Nobody flies before saying who they are: showMenu sends a visitor without a name to the gate.
    this.showMenu();
    requestAnimationFrame((t) => {
      this.last = t;
      requestAnimationFrame(this.frame);
    });
  }

  // ------------------------------------------------------------------ screens

  private setScreen(el: HTMLElement | null): void {
    if (this.screen) this.screen.remove();
    if (this.planScreen && el !== this.planScreen.root) {
      this.planScreen.dispose();
      this.planScreen = null;
    }
    this.screen = el;
    this.setupScreen = null;
    if (el) {
      this.ui.append(el);
      // Enter should do the obvious thing: the row a list marks as next, or the main button.
      const first = el.querySelector<HTMLElement>('[data-autofocus]:not([disabled])') ?? el.querySelector<HTMLElement>('.btn.primary:not([disabled])');
      first?.focus({ preventScroll: true });
    }
    this.input.clearKeys();
    this.input.capture = el === null;
    this.hud.show(el === null);
  }

  /**
   * What is plugged in, judged from the saved setup and not from which device
   * moved last, so that touching the keyboard in a menu does not redraw it.
   */
  private controllerStatus(): ControllerStatus {
    const f = this.input.frame;
    const saved = f.deviceName ? this.input.profileFor(f.deviceName) : null;
    const source = f.deviceName === null ? 'keyboard' : saved && saved.throttleMode === 'full' ? 'radio' : 'gamepad';
    return { name: f.deviceName, needsSetup: f.needsSetup, blocked: this.input.blocked, source };
  }

  private nextUp(): LessonDef | null {
    for (const l of LESSONS) {
      if (this.progress.get(l.id).bestMedal === 'none') return this.progress.isUnlocked(l) ? l : null;
    }
    return null;
  }

  private showMenu(): void {
    if (!this.callsign && !this.unrecorded && !this.noGate) {
      this.showGate();
      return;
    }
    this.endFlight();
    this.state = 'menu';
    const c = this.controllerStatus();
    this.menuKey = `${c.name}|${c.needsSetup}|${c.blocked}|${c.source}`;
    const next = this.nextMission();
    this.setScreen(
      titleScreen(
        { progress: this.progress, campaign: this.campaign, missions: this.missions, controller: c, nextMission: next, pilot: this.callsign, waiting: this.uploader.status.waiting, workshop: this.workshop, study: this.study !== null },
        {
          play: () => (next ? this.showMissionBriefing(next) : this.showOperations()),
          operations: () => this.showOperations(),
          school: () => this.showSchool(),
          freeFlight: () => this.showFree(),
          workshop: () => this.showWorkshop(),
          setup: () => this.showSetup('menu'),
          settings: () => this.showSettings('menu'),
          info: () => this.showInfo('menu'),
          pilot: () => this.showPilot(),
          leaderboard: () => this.showLeaderboard('menu'),
        },
      ),
    );
  }

  /** The campaign list: every entry with its stars, best score and whether it is open. */
  private showOperations(): void {
    this.endFlight();
    this.state = 'ops';
    this.setScreen(
      operationsScreen(
        { campaign: this.campaign, missions: this.missions, nextMission: this.nextMission() },
        { mission: (m) => this.showMissionBriefing(m), back: () => this.showMenu() },
      ),
    );
  }

  /** What operations and free flight are flown on: the build on the bench, or for a study flight the stock five-inch. */
  private flightBuild(): Build {
    if (this.forcedBuild) return this.forcedBuild;
    return this.study === 'stock' ? buildQuad('freestyle5') : this.workshop.build();
  }

  /** The workshop: the drone on the bench, its parts, its levels. */
  private showWorkshop(): void {
    // A study flight has nothing to choose.
    if (this.study) {
      this.showMenu();
      return;
    }
    this.endFlight();
    this.state = 'workshop';
    const view = this.view;
    this.workshopScreen?.dispose();
    const screen = new WorkshopScreen({
      workshop: this.workshop,
      show: (build) => view.benchShow(build.params, build.look),
      focus: (slot) => view.benchFocus(slot),
      pulse: (slot) => view.benchPulse(slot),
      orbit: (dx, dy) => view.benchOrbit(dx, dy),
      zoom: (delta) => view.benchZoom(delta),
      anchor: (slot, out) => view.benchAnchor(slot, out),
      sound: (kind) => {
        this.audio.start();
        this.audio.ui(kind);
      },
      testFlight: () => {
        this.freeFrom = 'workshop';
        this.startFree();
      },
      back: () => this.showMenu(),
    });
    this.workshopScreen = screen;
    this.setScreen(screen.root);
  }

  /** The flight school list: stages and lessons. */
  private showSchool(): void {
    this.endFlight();
    this.state = 'school';
    this.setScreen(
      schoolScreen(
        { progress: this.progress, nextLesson: this.nextUp() ?? this.firstUnpassed() },
        { lesson: (l) => this.showBriefing(l), checklist: () => this.showChecklist(), back: () => this.showMenu() },
      ),
    );
  }

  /** "How it works". Opened from the title screen or from the pause screen. */
  private showInfo(from: 'menu' | 'paused'): void {
    this.returnTo = from;
    this.state = 'info';
    this.setScreen(infoScreen({ back: () => this.closeOverlay(), setup: () => this.showSetup(from) }));
  }

  /** The first operation that is open and not yet completed. */
  private nextMission(): MissionDef | null {
    for (const m of this.missions) {
      if (this.campaign.get(m.id).bestStars === 0) return this.campaign.isUnlocked(m) ? m : null;
    }
    return null;
  }

  private showMissionBriefing(def: MissionDef): void {
    this.endFlight();
    this.state = 'mbrief';
    this.missionDef = def;
    this.setScreen(
      missionBriefingScreen(
        def,
        missionLabel(this.missions, def, true),
        this.campaign.get(def.id),
        this.settings.opsAssist,
        this.controllerStatus(),
        (canvas, show) => drawMissionMap(canvas, this.scenery, this.world, def, { show }),
        this.settings.camera,
        {
          fly: () => this.startMission(def),
          back: () => this.showOperations(),
          setup: () => this.showSetup('menu'),
          assist: (v) => {
            this.settings.opsAssist = v;
            saveSettings(this.store, this.settings);
          },
          view: (v) => {
            this.settings.camera = v;
            saveSettings(this.store, this.settings);
          },
          workshop: this.study ? null : () => this.showWorkshop(),
          plan: def.tutorial ? null : () => this.showPlan(def),
        },
        // The guided first flight is flown on the reference drone, so there is nothing to choose.
        def.tutorial ? null : this.aircraftLine(def),
      ),
    );
  }

  // ----- the plan

  private planFor(def: MissionDef): FlightPlan {
    return cleanPlan(def, this.plans[def.id]);
  }

  private keepPlan(def: MissionDef, plan: FlightPlan): void {
    this.plans[def.id] = plan;
    try {
      this.store.setItem(PLANS_KEY, JSON.stringify(this.plans));
    } catch {
      // No storage: the plan lasts as long as the page.
    }
  }

  /** What a route is costed for: the build from the workshop, or the reference five-inch. */
  private planCraft(def: MissionDef): { craft: Craft; name: string } {
    if (def.tutorial) return { craft: STOCK_CRAFT, name: 'Reference five-inch' };
    const b = this.flightBuild();
    return { craft: craftOf(bench(b).sheet), name: this.aircraftLine(def).name };
  }

  /** Put an operation's solid things in the world: its parked targets, towers and masts, on top of the scenery. */
  private missionWorld(def: MissionDef): void {
    this.world.clearColliders();
    addSceneryColliders(this.world, this.scenery);
    const solid = missionColliders(def, this.world);
    for (const b of solid.boxes) this.world.addBox(b);
    for (const c of solid.capsules) this.world.addCapsule(c);
  }

  private showPlan(def: MissionDef): void {
    this.endFlight();
    this.state = 'plan';
    this.missionDef = def;
    // The figures use the mission's own line of sight, so the world must hold what the mission would put in it.
    this.missionWorld(def);
    const { craft, name } = this.planCraft(def);
    const screen = new PlanScreen({
      def,
      label: missionLabel(this.missions, def, true),
      plan: this.planFor(def),
      craft,
      craftName: name,
      draw: (canvas, d, opts) => drawMissionMap(canvas, this.scenery, this.world, d, opts),
      stats: (plan) => planStats(def, plan, this.world, craft),
      changed: (plan) => this.keepPlan(def, plan),
      launch: (plan) => {
        this.keepPlan(def, plan);
        this.startMission(def);
      },
      back: () => this.showMissionBriefing(def),
    });
    this.setScreen(screen.root);
    this.planScreen = screen;
  }

  /** For the debrief: the route that was planned against the one that was flown. */
  private plannedPanel(def: MissionDef, result: MissionResult): { draw(canvas: HTMLCanvasElement): void; rows: [string, string, string][] } | null {
    const plan = this.plan;
    const stats = this.plannedStats;
    const run = this.recorder?.snapshot();
    if (!plan || !stats || !run || plan.waypoints.length === 0) return null;
    const flown = planDef(def, plan);
    // The track over the ground, broken wherever a fresh drone was put down.
    const st = run.state;
    const legs: [number, number][][] = [];
    let leg: [number, number][] = [];
    let length = 0;
    for (let i = 0; i < st.count; i++) {
      const x = st.pos[i * 3]!;
      const z = st.pos[i * 3 + 2]!;
      const last = leg[leg.length - 1];
      if (last && Math.hypot(x - last[0], z - last[1]) > 25) {
        legs.push(leg);
        leg = [];
      } else if (last && st.flags[i]! & FLAG_ARMED) length += Math.hypot(x - last[0], z - last[1]);
      leg.push([x, z]);
    }
    legs.push(leg);
    const mins = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.round(sec) % 60).padStart(2, '0')}`;
    const rows: [string, string, string][] = [
      ['Distance', `${Math.round(stats.length)} m`, `${Math.round(length)} m`],
      ['Time', mins(stats.seconds), mins(result.time)],
    ];
    if (flown.lookouts.length > 0) rows.push(['In view of a sentry', `${Math.round(stats.seenSeconds.reduce((a, b) => a + b, 0))} s`, `${Math.round(this.seenSeconds)} s`]);
    return {
      rows,
      draw: (canvas) => {
        const v = drawMissionMap(canvas, this.scenery, this.world, flown, { noRoute: true, plain: true });
        if (!v) return;
        drawRoute(v, flown.launch, plan, null, false);
        const g = v.g;
        g.strokeStyle = '#ff6a00';
        g.lineWidth = 2;
        g.lineJoin = 'round';
        for (const l of legs) {
          g.beginPath();
          l.forEach(([x, z], i) => (i === 0 ? g.moveTo(v.toX(x), v.toY(z)) : g.lineTo(v.toX(x), v.toY(z))));
          g.stroke();
        }
      },
    };
  }

  private showMissionDebrief(): void {
    const m = this.mission;
    const def = this.missionDef;
    if (!m || !def || !m.result) {
      this.showMenu();
      return;
    }
    this.state = 'mdebrief';
    this.audio.silence();
    this.sendRun(m.result.completed ? 'completed' : 'failed');
    const i = this.missions.indexOf(def);
    const next = this.missions[i + 1] ?? null;
    this.setScreen(
      missionDebriefScreen(
        m.result,
        def,
        this.rankBefore,
        this.campaign.totalScore(),
        next,
        next !== null && this.campaign.isUnlocked(next),
        {
          again: () => this.startMission(def),
          next: () => (next ? this.showMissionBriefing(next) : this.showOperations()),
          menu: () => this.showOperations(),
          replay: this.canReplay() ? () => this.showReplay('mdebrief') : undefined,
          leaderboard: def.tutorial ? undefined : () => this.showLeaderboard('mdebrief', def.id),
        },
        this.recordedLine(),
        this.awardPanel(),
        this.lastWord(),
        this.plannedPanel(def, m.result),
      ),
    );
  }

  /** What was said on the radio when the operation ended, for the debrief. */
  private lastWord(): RadioLine | null {
    const log = this.radio?.log ?? [];
    for (let i = log.length - 1; i >= 0; i--) if (log[i]!.cue === 'won' || log[i]!.cue === 'failed') return log[i]!;
    return null;
  }

  /** One frame of the radio: start-up, what the flight's numbers show, and what is on the air. */
  private radioStep(dt: number, mission: MissionSession, radio: Radio): void {
    const quad = this.quad;
    if (quad.armed && !this.launched) {
      this.launched = true;
      radio.cue('launch', 0);
    }
    if (!mission.result) {
      radio.watch(dt, {
        exposure: mission.ops.exposure,
        seen: mission.ops.seen,
        signal: mission.ops.signal,
        timeLeft: mission.ops.timeLeft,
        battery: quad.battery.infinite ? 1 : quad.battery.soc,
        progress: this.radioProgress,
        flying: quad.armed && !quad.crashed && !mission.awaitingRespawn && !mission.rescuing,
        bingo: this.plan?.bingo ?? 0,
      });
      if (mission.ops.seen) this.seenSeconds += dt;
    }
    const now = radio.step(dt);
    this.hud.setRadio(now);
    if (now?.began) {
      this.audio.ui('radio');
      // In the recording, so a study can tell what the pilot had been told. It changes nothing when the run is flown again.
      this.recorder?.note('radio', now.cue);
    }
  }

  /** The lesson to offer on the main button: the first one without a medal that is open. */
  private firstUnpassed(): LessonDef | null {
    let lastOpen: LessonDef | null = null;
    for (const l of LESSONS) {
      if (!this.progress.isUnlocked(l)) break;
      lastOpen = l;
      if (this.progress.get(l.id).bestMedal === 'none') return l;
    }
    // Everything open has a medal: either the school is finished or the next lesson needs a better one.
    const allPassed = LESSONS.every((l) => this.progress.get(l.id).bestMedal !== 'none');
    return allPassed ? null : lastOpen;
  }

  private showBriefing(l: LessonDef): void {
    this.endFlight();
    this.state = 'briefing';
    this.lesson = l;
    this.setScreen(
      briefingScreen(l, this.progress.get(l.id), this.controllerStatus(), {
        fly: () => this.startLesson(l),
        back: () => this.showSchool(),
        setup: () => this.showSetup('menu'),
      }),
    );
  }

  private showFree(): void {
    this.endFlight();
    this.state = 'free';
    this.setScreen(
      freeFlightScreen(
        this.settings,
        {
          changed: () => this.applySettings(true),
          fly: () => {
            this.freeFrom = 'free';
            this.startFree();
          },
          back: () => this.showMenu(),
          workshop: this.study ? null : () => this.showWorkshop(),
        },
        this.aircraftLine(),
        this.awardPanel(),
      ),
    );
  }

  private showSettings(from: 'menu' | 'paused'): void {
    this.returnTo = from;
    this.state = 'settings';
    this.setScreen(
      settingsScreen(this.settings, {
        changed: () => this.applySettings(true),
        close: () => this.closeOverlay(),
        resetProgress: () => {
          this.progress.reset();
          this.campaign.reset();
        },
      }),
    );
  }

  private showSetup(from: 'menu' | 'paused'): void {
    this.returnTo = from;
    this.state = 'setup';
    const s = new SetupScreen(this.input, { close: () => this.closeOverlay() });
    this.setScreen(s.el);
    this.setupScreen = s;
  }

  private showChecklist(): void {
    this.state = 'checklist';
    this.setScreen(checklistScreen({ back: () => this.showSchool() }));
  }

  private closeOverlay(): void {
    if (this.returnTo === 'paused' && this.flightActive) this.pause();
    else this.showMenu();
  }

  private pause(): void {
    if (!this.flightActive) return;
    this.state = 'paused';
    this.audio.silence();
    const kind = this.missionDef && this.mission ? (this.missionDef.tutorial ? 'training' : 'mission') : this.lesson ? 'lesson' : 'free';
    const title = kind === 'mission' || kind === 'training' ? this.missionDef!.title : kind === 'lesson' ? this.lesson!.title : 'Free flight';
    this.setScreen(
      pauseScreen(title, kind, {
        resume: () => this.resume(),
        restart: () => this.restartFlight(),
        settings: () => this.showSettings('paused'),
        setup: () => this.showSetup('paused'),
        info: () => this.showInfo('paused'),
        replay: this.canReplay() ? () => this.showReplay('paused') : undefined,
        quit: () => {
          this.session?.abort('Left the lesson');
          this.mission?.abort('Called off');
          // A free flight goes back to where it was started: the workshop for a test flight, else its own screen (which says what it earned).
          if (this.flightKind === 'free') {
            if (this.freeFrom === 'workshop') this.showWorkshop();
            else this.showFree();
          } else this.showMenu();
        },
      }),
    );
  }

  /** Start the current lesson, operation or free flight again from the pad. */
  private restartFlight(): void {
    if (this.mission && this.missionDef) this.startMission(this.missionDef);
    else if (this.lesson) this.startLesson(this.lesson);
    else this.startFree();
  }

  private autoPause(): void {
    if (this.state === 'flying' && this.finishAt < 0) this.pause();
  }

  private resume(): void {
    this.state = 'flying';
    this.setScreen(null);
    this.stepper.reset();
    // Whatever the arm switch says now, it must be cycled before it can arm again.
    this.switchSeen = false;
  }

  private showDebrief(): void {
    const s = this.session;
    const l = this.lesson;
    if (!s || !l || !s.result) {
      this.showMenu();
      return;
    }
    this.state = 'debrief';
    this.audio.silence();
    this.sendRun(s.result.completed ? 'completed' : 'failed');
    const next = nextLesson(l.id) ?? null;
    this.setScreen(
      debriefScreen(s.result, l, next, next !== null && this.progress.isUnlocked(next), {
        again: () => this.startLesson(l),
        next: () => (next ? this.showBriefing(next) : this.showSchool()),
        menu: () => this.showSchool(),
        replay: this.canReplay() ? () => this.showReplay('debrief') : undefined,
      }, this.awardPanel()),
    );
  }

  /** What the flight just flown earned its airframe, as a panel for the screen after it. A level gained is heard. */
  private awardPanel(): HTMLElement | null {
    const a = this.lastAward;
    // A study flight has no workshop to open anything in.
    if (!a || this.study) return null;
    if (a.levelAfter > a.levelBefore) this.audio.ui('level');
    else if (a.unlocked.length > 0) this.audio.ui('unlock');
    return xpPanel(a);
  }

  /** The aircraft the next operation or free flight will be flown on, in a line, for the screens before a flight. */
  private aircraftLine(def?: MissionDef): { name: string; detail: string; caution: string } {
    const w = this.workshop;
    const b = this.flightBuild();
    const s = bench(b);
    const saved = w.current(b.airframe);
    // Is this build short of what the operation asks? Said plainly, never enforced: the pilot may know better.
    const cautions: string[] = [];
    if (def) {
      const reach = missionReach(def);
      // Past about one and a half times its range an analog picture is more noise than picture; a digital one is gone sooner.
      const usable = s.sheet.range * (b.link.digital ? 1.25 : 1.6);
      if (reach > usable) cautions.push(`The far end is ${Math.round(reach)} m away and this build's picture is clear to ${Math.round(s.sheet.range)} m.`);
      // Supplies are weight: what is left of the build's thrust with them on board.
      const supplies = missionLoad(def);
      if (supplies > 0) {
        const loaded = (s.sheet.twr * b.params.mass) / (b.params.mass + supplies);
        const grams = Math.round(supplies * 1000);
        if (loaded < 1.6) cautions.push(`This build cannot lift the ${grams} g of supplies.`);
        else if (loaded < 2.6) cautions.push(`With the ${grams} g of supplies on board it has ${loaded.toFixed(1)} : 1 of thrust: it will climb and stop slowly.`);
      }
      if (s.sheet.hoverMin * 60 < def.parTime * 1.5) cautions.push(`About ${s.sheet.hoverMin.toFixed(1)} min in the air for an operation that takes ${Math.round(def.parTime / 6) / 10} min flown well.`);
    }
    return {
      name: `${AIRFRAMES[b.airframe].name} · ${this.study ? 'stock, for the study' : b.stock ? 'stock' : saved.name}`,
      detail: `${s.character}. ${Math.round(s.sheet.weight)} g, ${s.sheet.twr.toFixed(1)} : 1, about ${Math.round(s.sheet.hoverMin)} min in the air.`,
      caution: cautions.join(' '),
    };
  }

  private fullscreen(): void {
    try {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      else void document.documentElement.requestFullscreen().catch(() => undefined);
    } catch {
      /* not allowed here (embedded page): nothing to do */
    }
  }

  private resize(): void {
    this.view.resize(window.innerWidth, window.innerHeight);
  }

  private applySettings(save: boolean): void {
    const s = this.settings;
    if (s.quality !== this.appliedQuality) {
      this.appliedQuality = s.quality;
      this.view.setQuality(s.quality);
    }
    if (s.sky !== this.appliedSky) {
      this.appliedSky = s.sky;
      this.view.setSky(s.sky);
    }
    this.view.setCameraSettings({ tilt: s.cameraTilt, fov: s.fov, fisheye: s.fisheye });
    if (this.flightActive && this.viewMode !== 'los' && this.viewMode !== s.camera) {
      this.viewMode = s.camera;
      this.view.setMode(s.camera);
    }
    this.audio.setVolume(s.volume);
    this.audio.setMuted(!s.sound);
    if (this.flightActive) {
      const c = this.quad.fc.config;
      const before = JSON.stringify([c.rates, c.throttleLimit, c.throttleExpo]);
      if (!this.lessonRates && !this.easy) c.rates = s.rates;
      c.throttleLimit = s.throttleLimit / 100;
      if (!this.easy) c.throttleExpo = s.throttleExpo / 100;
      // The recording holds the settings the flight started with; a change mid-flight is beyond it.
      if (JSON.stringify([c.rates, c.throttleLimit, c.throttleExpo]) !== before) this.recorder?.markInexact();
    }
    if (save) saveSettings(this.store, s);
  }

  // ------------------------------------------------------------------ pilot name, sending flights, leaderboard

  /**
   * Hand the current flight to the uploader, once. Nothing is sent without a
   * pilot name, for a flight driven by a test hook, or for a flight too short
   * to be one.
   */
  private sendRun(ended: RunEnding): void {
    const rec = this.recorder;
    if (!rec || this.runSent || !this.callsign || this.scripted) return;
    if (rec.seconds < 3) return;
    const run = rec.snapshot();
    // Never armed: the pilot looked at the pad and left.
    if (!run.events.some((e) => e.type === 'arm')) return;
    this.runSent = true;
    void this.uploader.add(run, this.callsign, ended).catch(() => undefined);
  }

  /** What to call the end of a flight that is being left rather than finished. */
  private leaving(): RunEnding {
    const rec = this.recorder;
    if (!rec) return 'abandoned';
    const result = this.mission?.result ?? this.session?.result ?? null;
    if (result) return result.completed ? 'completed' : 'failed';
    return this.lesson || this.mission ? 'abandoned' : 'free';
  }

  /** One line for the after-action screen: was this flight recorded, and as whom. */
  private recordedLine(): string {
    if (this.scripted) return '';
    if (!this.callsign) return 'Not recorded. Set a pilot name on the title screen to record flights and join the leaderboard.';
    return `Recorded as ${this.callsign}.`;
  }

  private showPilot(): void {
    this.endFlight();
    this.state = 'pilot';
    this.setScreen(
      pilotScreen(this.callsign, {
        change: () => {
          this.callsign = null;
          savePilot(this.store, null);
          this.unrecorded = false;
          this.showGate();
        },
        back: () => this.showMenu(),
      }),
    );
  }

  /** The door: a pilot name, new or returning, before anything else. */
  private showGate(): void {
    this.endFlight();
    this.state = 'gate';
    this.setScreen(
      pilotGate({
        enter: (mode, typed) => enterAs(this.uploader, mode, typed),
        done: (name) => {
          this.callsign = name;
          savePilot(this.store, name);
          this.unrecorded = false;
          void this.uploader.flush();
          this.showMenu();
        },
        unrecorded: () => {
          this.unrecorded = true;
          this.showMenu();
        },
      }),
    );
  }

  private showLeaderboard(from: 'menu' | 'mdebrief', task?: string): void {
    const ops = this.missions.filter((m) => !m.tutorial);
    const first = task ?? this.nextMission()?.id ?? ops[0]!.id;
    const selected = ops.some((m) => m.id === first) ? first : ops[0]!.id;
    if (from === 'menu') this.endFlight();
    this.state = 'leaderboard';
    const assists: Record<string, string> = {};
    for (const [k, v] of Object.entries(ASSIST_INFO)) assists[k] = v.label;
    const screen = new LeaderboardScreen(
      ops.map((m) => ({ id: m.id, label: `${missionLabel(this.missions, m)}: ${m.title}` })),
      selected,
      this.callsign,
      assists,
      {
        task: (id) => this.loadLeaderboard(id),
        back: () => this.closeLeaderboard(),
        board: (stockOnly) => {
          if (this.leaderboard) this.leaderboard.stockOnly = stockOnly;
          this.loadLeaderboard(this.leaderboard?.task ?? selected);
        },
      },
    );
    this.leaderboard = { screen, from, task: selected, stockOnly: false };
    this.setScreen(screen.el);
    this.loadLeaderboard(selected);
  }

  private loadLeaderboard(task: string): void {
    const lb = this.leaderboard;
    if (!lb) return;
    lb.task = task;
    const stockOnly = lb.stockOnly;
    lb.screen.loading();
    this.uploader.leaderboard(task, 25, stockOnly).then(
      (rows) => {
        // The pilot may have picked another operation or board, or left, while this was on its way.
        if (this.leaderboard === lb && lb.task === task && lb.stockOnly === stockOnly) lb.screen.show(rows);
      },
      (e) => {
        if (this.leaderboard !== lb || lb.task !== task || lb.stockOnly !== stockOnly) return;
        lb.screen.fail(e instanceof NoSuchBoard ? 'This board is not set up in the flight database yet. The board for any aircraft is.' : 'The leaderboard could not be reached. Check the connection and try again.');
      },
    );
  }

  private closeLeaderboard(): void {
    const from = this.leaderboard?.from ?? 'menu';
    this.leaderboard = null;
    if (from === 'mdebrief' && this.flightActive && this.mission?.result) this.showMissionDebrief();
    else this.showMenu();
  }

  // ------------------------------------------------------------------ replay

  /** Is there a recorded flight with something in it to show? */
  private canReplay(): boolean {
    return this.recorder !== null && this.recorder.seconds > 0.5;
  }

  /** Play back the flight just flown (or, from the pause menu, the flight so far). */
  private showReplay(from: 'mdebrief' | 'debrief' | 'paused'): void {
    const rec = this.recorder;
    if (!rec || !this.flightActive) return;
    const run = rec.snapshot();
    const h = run.header;
    const title = this.missionDef && h.kind === 'operation' ? `${missionLabel(this.missions, this.missionDef)}: ${this.missionDef.title}` : this.lesson && h.kind === 'lesson' ? this.lesson.title : 'Free flight';
    const r = h.result;
    const outcome = !r ? 'Flight in progress' : r.completed ? (r.medal && r.medal !== 'none' ? `Completed: ${r.medal}` : r.score !== null ? `Completed: ${r.score} points` : 'Completed') : (r.reason ?? 'Not completed');
    const screen = new ReplayScreen(title, outcome, {
      toggle: () => this.toggleReplay(),
      seek: (t) => this.seekReplay(t),
      speed: (x) => {
        if (this.replay) this.replay.speed = x;
      },
      view: () => this.replayView(),
      save: () => void this.saveRun(run, screen),
      back: () => this.closeReplay(),
    });
    this.replay = { run, time: 0, playing: true, speed: 1, from, view: 'chase', screen };
    this.state = 'replay';
    this.audio.silence();
    this.setScreen(screen.el);
    // Space and the arrow keys drive the replay, so they must not also press buttons or scroll.
    this.input.capture = true;
    this.view.setMode('chase');
  }

  private closeReplay(): void {
    const r = this.replay;
    this.replay = null;
    this.view.setMode(this.viewMode);
    if (!r || !this.flightActive) this.showMenu();
    else if (r.from === 'mdebrief') this.showMissionDebrief();
    else if (r.from === 'debrief') this.showDebrief();
    else this.pause();
  }

  private toggleReplay(): void {
    const r = this.replay;
    if (!r) return;
    // At the end, Play starts over.
    if (!r.playing && r.time >= runSeconds(r.run) - 0.01) r.time = 0;
    r.playing = !r.playing;
  }

  private seekReplay(seconds: number): void {
    const r = this.replay;
    if (!r) return;
    r.time = Math.max(0, Math.min(runSeconds(r.run), seconds));
    // The following camera starts afresh at the new place rather than swinging across the map to it.
    this.view.setMode(r.view);
  }

  private replayView(): void {
    const r = this.replay;
    if (!r) return;
    r.view = r.view === 'chase' ? 'fpv' : 'chase';
    this.view.setMode(r.view);
  }

  /** Write the recording to a file the pilot keeps: the same bytes that an upload would send. */
  private async saveRun(run: Run, screen: ReplayScreen): Promise<void> {
    try {
      const bytes = encodeRun(run);
      let blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
      let ext = 'stkr';
      if (typeof CompressionStream !== 'undefined') {
        blob = await new Response(blob.stream().pipeThrough(new CompressionStream('gzip'))).blob();
        ext = 'stkr.gz';
      }
      const name = `sticktime-${run.header.task ?? 'free-flight'}-${run.header.startedAt.slice(0, 19).replace(/[:T]/g, '-')}.${ext}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      // A page shown inside another page is often not allowed to save files, and cannot tell whether it was.
      let framed = true;
      try {
        framed = window.self !== window.top;
      } catch {
        /* cross-origin parent: framed */
      }
      const size = `${Math.max(1, Math.round(blob.size / 1024))} kB`;
      screen.say(framed ? `Sent ${name} (${size}) to the browser. If no file appears, open the game in its own tab: an embedded page may not be allowed to save.` : `Saved ${name} (${size})`);
    } catch {
      screen.say('Could not save the file here');
    }
  }

  private drawReplay(dt: number): void {
    const r = this.replay!;
    const duration = runSeconds(r.run);
    if (r.playing) {
      r.time += dt * r.speed;
      if (r.time >= duration) {
        r.time = duration;
        r.playing = false;
      }
    }
    const st = sampleState(r.run, r.time, this.replaySample);
    const fs = this.fs;
    fs.pos.set(st.x, st.y, st.z);
    fs.quat.set(st.qx, st.qy, st.qz, st.qw);
    // The props turn at the speed the recorded motor commands ask for.
    const omega = st.armed ? st.motor * this.quad.params.maxOmega : 0;
    const turn = r.playing ? omega * dt * r.speed : 0;
    for (let i = 0; i < 4; i++) {
      this.replayOmega[i] = omega;
      this.replayProps[i] = (this.replayProps[i]! + turn) % (Math.PI * 2);
    }
    fs.propAngle = this.replayProps;
    fs.motorOmega = this.replayOmega;
    fs.armed = st.armed;
    fs.time = this.clock;
    fs.dt = dt;
    fs.linkNoise = 0;
    fs.fade = 1;
    fs.course = this.session ? this.session.hud : this.mission ? this.mission.hud : null;
    fs.wind = this.world.windConfig;
    fs.ghost = null;
    fs.shake = 0;
    this.view.render(fs);

    sampleSticks(r.run, r.time, this.replaySticks);
    const ground = Math.max(this.world.heightAt(st.x, st.z), this.world.waterLevel);
    r.screen.update({
      time: r.time,
      duration,
      playing: r.playing,
      speed: r.speed,
      groundSpeed: st.speed,
      height: Math.max(0, st.y - ground),
      sticks: this.replaySticks,
      armed: st.armed,
      crashed: st.crashed,
    });
  }

  // ------------------------------------------------------------------ starting and ending flights

  private configureFlight(o: {
    /** A reference aircraft by its key, or a build from the workshop. */
    quad: string | Build;
    mode: FlightMode;
    trainer: number;
    /** Height hold on top of self-levelling: the Easy assist. */
    easy?: boolean;
    rates: RatesProfile;
    wind: WindConfig;
    batteryUsed: number;
    drain: boolean;
    spawn: { x: number; y: number; z: number; heading: number };
    /** What is being flown, for the recording. */
    run: { kind: RunKind; task: string | null; assist: string | null; plan?: PlanRecord };
  }): void {
    const build = typeof o.quad === 'string' ? null : o.quad;
    const key = build ? build.code : QUAD_PRESETS[o.quad as string] ? (o.quad as string) : 'freestyle5';
    const params: QuadParams = build ? build.params : QUAD_PRESETS[key]!;
    this.quadKey = key;
    this.build = build;
    this.flightKind = o.run.kind;
    this.airborne = 0;
    this.lastAward = null;
    this.launchHeading = o.spawn.heading;
    const easy = o.easy === true;
    const controller = {
      rates: easy ? EASY_RATES : o.rates,
      mode: easy ? ('angle' as const) : o.mode,
      acroTrainerLimit: !easy && o.mode === 'acro' ? o.trainer : 0,
      throttleLimit: this.settings.throttleLimit / 100,
      altHold: easy,
      angleLimit: easy ? EASY_ANGLE_LIMIT : ANGLE_TILT,
      // Manual throttle: flatten the curve around the hover point, as pilots do with Betaflight's throttle expo.
      throttleMid: hoverThrottle(params),
      throttleExpo: easy ? 0 : this.settings.throttleExpo / 100,
      // A GPS or a flow sensor on the build: the Easy assist also holds position (a flow sensor only near a surface).
      posHold: easy && build !== null && build.features.posHold,
      posHoldMaxAgl: build ? build.features.posHoldMax : 1e9,
      // A rangefinder: height hold follows roofs and floors, and the motors stop when held down after a landing.
      surfaceHold: easy && build !== null && build.features.surface,
      landDisarm: easy && build !== null && build.features.surface,
    };
    // A flight that is being replaced (restart, another task) is sent as it stands.
    this.sendRun(this.leaving());
    this.quad = new Quad(params, controller);
    this.replay = null;
    this.runSent = false;
    this.scripted = false;
    this.recorder = new RunRecorder({
      game: __GAME_VERSION__,
      id: newRunId(),
      startedAt: new Date().toISOString(),
      kind: o.run.kind,
      task: o.run.task,
      assist: o.run.assist,
      quad: key,
      ...(this.study ? { study: this.study } : {}),
      ...(o.run.plan ? { plan: o.run.plan } : {}),
      // The build's own numbers go with the recording, so it re-flies exactly whatever the catalogue says later.
      ...(build
        ? { build: { airframe: build.airframe, parts: { ...build.parts }, finish: build.finish, catalogue: CATALOGUE_VERSION, params: JSON.parse(JSON.stringify(build.params)) as QuadParams, link: { ...build.link }, features: { ...build.features } } }
        : {}),
      // A copy: the pilot's rates can be edited later, the recording must keep what was flown.
      controller: JSON.parse(JSON.stringify(controller)) as typeof controller,
      cameraTilt: this.settings.cameraTilt,
      wind: { ...o.wind },
      batteryDrain: o.drain,
      input: this.input.frame.source,
      view: this.settings.camera,
    });
    this.easy = easy;
    this.input.climbMode = easy;
    const viewKey = build ? `${key}|${build.finish}` : key;
    if (viewKey !== this.viewQuadKey) {
      this.viewQuadKey = viewKey;
      this.view.setQuad(params, build?.look);
    }
    this.audio.setAirframe(params, build ? build.look.blades : 3);
    this.world.windConfig = o.wind;
    this.quad.battery.infinite = !o.drain;
    this.batteryUsedAtStart = o.batteryUsed * params.battery.capacityMah;
    this.placeQuad(o.spawn.x, o.spawn.y, o.spawn.z, o.spawn.heading, this.batteryUsedAtStart);
    this.pilot.set(o.spawn.x + Math.sin(o.spawn.heading) * 6, o.spawn.y + 1.65, o.spawn.z + Math.cos(o.spawn.heading) * 6);

    this.flightActive = true;
    this.flightTime = 0;
    this.fade = 0;
    this.finishAt = -1;
    this.refusalUntil = 0;
    this.batteryAlarm = 0;
    this.occlusion = 0;
    this.lastGood = '';
    this.toast = null;
    this.viewMode = this.settings.camera;
    this.view.setMode(this.viewMode);
    this.state = 'flying';
    this.setScreen(null);
    this.stepper.reset();
  }

  /** Put the quad down at rest, disarmed, with a given amount of the pack already used. */
  private placeQuad(x: number, y: number, z: number, heading: number, usedMah: number): void {
    const q = this.quad;
    q.reset(x, y, z, heading);
    q.battery.usedMah = usedMah;
    q.battery.voltage = q.battery.openCircuit();
    q.battery.displayVoltage = q.battery.voltage;
    this.recorder?.spawn(q, heading);
    this.history.reset(q.pos, q.quat);
    this.input.zeroKeyboardThrottle();
    this.wasCrashed = false;
    this.switchSeen = false;
  }

  private startMission(def: MissionDef, withScene = true): void {
    this.clearMission();
    this.lesson = null;
    this.session = null;
    this.lessonRates = false;
    this.missionDef = def;
    // Parked targets, sentry towers and jammer masts are solid.
    this.missionWorld(def);
    // The pilot's plan: it may launch the operation from another pad. (The guided first flight has none.)
    const plan = def.tutorial ? null : this.planFor(def);
    const planned = planDef(def, plan);
    // The tutorial is written for the Easy assist.
    const assist: Assist = def.tutorial ? 'easy' : this.settings.opsAssist;
    // The guided first flight is on the reference five-inch; every other operation is flown on the build from the workshop.
    const build = def.tutorial ? null : this.flightBuild();
    // A stronger link holds its picture a little closer to a jammer (a rule of this game; none is immune).
    const jam = build ? build.link.jamScale : 1;
    const flown = jam === 1 ? planned : { ...planned, jammers: planned.jammers.map((j) => ({ ...j, radius: j.radius * jam })) };
    // A GPS can fly the drone back out of a jammer, on the assist that can be flown by its own sticks.
    const rescue = build !== null && build.features.rescue && assist === 'easy';
    const mission = new MissionSession(flown, this.world, { cameraTilt: this.settings.cameraTilt, assist, tagRange: build?.features.tagRange, hook: build?.features.hook, rescue, voices: true });
    this.mission = mission;
    this.radio = new Radio(def.radio, def.id, this.campaign.get(def.id).attempts);
    // On the guided first flight the prompts on the screen do the talking; the radio keeps to what matters.
    this.radio.quiet = def.tutorial === true;
    this.radioProgress = 0;
    this.launched = false;
    this.plan = plan;
    this.plannedStats = plan ? planStats(def, plan, this.world, this.planCraft(def).craft) : null;
    this.seenSeconds = 0;
    if (plan) {
      // The small map in the corner: the operation, with the pilot's route on it, drawn once.
      const mini = document.createElement('canvas');
      const mv = drawMissionMap(mini, this.scenery, this.world, planned, { noRoute: true, plain: true, size: [164, 164] });
      if (mv) drawRoute(mv, planned.launch, plan, null, false);
      this.hud.setMap(mv ? mini : null, mv);
    } else this.hud.setMap(null, null);
    this.view.setLayout(mission.layout, true);
    this.view.setMission(mission);
    if (def.sky && def.sky !== this.appliedSky) {
      this.appliedSky = def.sky;
      this.view.setSky(def.sky);
    }
    this.rankBefore = rankFor(this.campaign.totalScore()).name;
    this.lostAt = -1;
    this.feedLost = false;
    this.shake = 0;
    this.coach = def.tutorial ? new TutorialCoach() : null;
    this.configureFlight({
      run: { kind: 'operation', task: def.id, assist, ...(plan ? { plan: planRecord(def, plan) } : {}) },
      quad: build ?? def.quad ?? 'freestyle5',
      mode: assist === 'angle' ? 'angle' : 'acro',
      trainer: assist === 'limit' ? 55 : 0,
      easy: assist === 'easy',
      rates: this.settings.rates,
      wind: def.wind ?? CALM,
      batteryUsed: 0,
      drain: true,
      spawn: mission.layout.spawn,
    });
    // The first time an operation is launched, a look at it first. A retry goes straight to the pad.
    if (withScene && this.settings.scenes && !def.tutorial && !this.sceneSeen.has(def.id)) {
      this.sceneSeen.add(def.id);
      const act = def.act ?? 1;
      if (this.playScene('launch', launchScene(planned, plan, this.world, { over: `Act ${act} · ${ACTS[act - 1] ?? ''}`, title: def.title }), null)) return;
    }
    if (!def.tutorial) this.say(`${missionLabel(this.missions, def)}: ${def.title}`, 'info', 3.5);
  }

  // ----- cut scenes

  private playScene(kind: 'launch' | 'ending', shots: Shot[], run: Run | null): boolean {
    if (shots.length === 0) return false;
    this.scene = { kind, scene: new Scene(shots), run, shot: 0 };
    this.state = 'scene';
    this.hud.show(false);
    this.cineUi.show(true);
    this.audio.silence();
    this.input.clearKeys();
    return true;
  }

  private endScene(): void {
    const s = this.scene;
    this.scene = null;
    this.cineUi.show(false);
    this.fs.cine = null;
    if (!s) return;
    if (s.kind === 'launch') {
      this.state = 'flying';
      this.hud.show(true);
      this.fade = 0;
      this.input.clearKeys();
    } else this.showMissionDebrief();
  }

  /** One frame of a cut scene. The simulation does not run: the drone is where it stands, or where the recording says it was. */
  private drawScene(dt: number): void {
    const s = this.scene!;
    const f = s.scene.step(dt);
    s.shot = f.shot;
    const fs = this.fs;
    const quad = this.quad;
    if (s.run && f.replayTime !== null) {
      const st = sampleState(s.run, f.replayTime, this.replaySample);
      fs.pos.set(st.x, st.y, st.z);
      fs.quat.set(st.qx, st.qy, st.qz, st.qw);
      const omega = st.armed ? st.motor * quad.params.maxOmega : 0;
      for (let i = 0; i < 4; i++) {
        this.replayOmega[i] = omega;
        this.replayProps[i] = (this.replayProps[i]! + omega * dt) % (Math.PI * 2);
      }
      fs.propAngle = this.replayProps;
      fs.motorOmega = this.replayOmega;
      fs.armed = st.armed;
    } else {
      fs.pos.copy(quad.pos);
      fs.quat.copy(quad.quat);
      // On the pad, in the last shot, the props are turning over: it is about to go.
      const turning = s.kind === 'launch' && f.shot === s.scene.shots.length - 1;
      for (let i = 0; i < 4; i++) {
        this.replayOmega[i] = turning ? quad.params.maxOmega * 0.12 : 0;
        this.replayProps[i] = (this.replayProps[i]! + this.replayOmega[i]! * dt) % (Math.PI * 2);
      }
      fs.propAngle = this.replayProps;
      fs.motorOmega = this.replayOmega;
      fs.armed = turning;
    }
    const c = this.cineCam;
    c.pos.x = f.pos.x;
    c.pos.y = f.pos.y;
    c.pos.z = f.pos.z;
    const look = f.look ?? fs.pos;
    c.look.x = look.x;
    c.look.y = look.y;
    c.look.z = look.z;
    if (f.look === null) {
      // A camera standing still and following the drone zooms to keep it a fair size in the picture, as one at a race does.
      const d = Math.hypot(fs.pos.x - c.pos.x, fs.pos.y - c.pos.y, fs.pos.z - c.pos.z);
      const want = Math.max(7, Math.min(f.fov, (2 * Math.atan(0.85 / Math.max(0.5, d)) * 180) / Math.PI));
      this.cineZoom = f.cut ? want : this.cineZoom + (want - this.cineZoom) * (1 - Math.exp(-dt * 5));
      // (In tenths of a degree, so the lens is not remade for nothing.)
      c.fov = Math.round(this.cineZoom * 10) / 10;
    } else c.fov = f.fov;
    fs.cine = c;
    fs.time = this.clock;
    fs.dt = dt;
    fs.linkNoise = 0;
    fs.fade = f.fade;
    fs.course = this.mission ? this.mission.hud : null;
    fs.wind = this.world.windConfig;
    fs.ghost = null;
    fs.shake = 0;
    this.view.render(fs);
    fs.cine = null;
    this.cineUi.set(f);
    if (f.done) this.endScene();
  }

  /** Take the last operation's objects out of the scene and put the pilot's own sky back. */
  private clearMission(): void {
    this.coach = null;
    this.hud.setCoach(null);
    this.radio = null;
    this.hud.setRadio(null);
    this.hud.setMap(null, null);
    this.plan = null;
    if (!this.mission) return;
    this.mission = null;
    this.view.setMission(null);
    if (this.appliedSky !== this.settings.sky) {
      this.appliedSky = this.settings.sky;
      this.view.setSky(this.settings.sky);
    }
  }

  private startLesson(l: LessonDef): void {
    const s = l.setup;
    this.clearMission();
    this.lesson = l;
    this.world.clearColliders();
    addSceneryColliders(this.world, this.scenery);
    const session = new Session(l, this.world, { ghost: this.progress.loadGhost(l.id) });
    addLayoutColliders(this.world, session.layout);
    this.session = session;
    this.lessonRates = s.rates !== undefined;
    this.view.setLayout(session.layout, s.guides === true);
    this.configureFlight({
      run: { kind: 'lesson', task: l.id, assist: null },
      quad: s.quad ?? 'freestyle5',
      mode: s.mode ?? 'acro',
      trainer: s.acroTrainerLimit ?? 0,
      rates: s.rates ?? this.settings.rates,
      wind: s.wind ?? CALM,
      batteryUsed: s.batteryUsed ?? 0,
      drain: s.batteryDrain !== false,
      spawn: session.layout.spawn,
    });
  }

  private startFree(): void {
    const st = this.settings;
    this.clearMission();
    this.lesson = null;
    this.session = null;
    this.lessonRates = false;
    this.world.clearColliders();
    addSceneryColliders(this.world, this.scenery);
    this.view.setLayout(null, false);
    const place = this.scenery.warzone.places;
    const starts: Record<string, { x: number; z: number; heading: number }> = {
      field: FREE_SPAWN,
      village: { x: place['op.southLaunch']!.x, z: place['op.southLaunch']!.z, heading: 0 },
      road: { x: place['op.westLaunch']!.x, z: place['op.westLaunch']!.z, heading: -1.3 },
      roadblock: { x: place['op.extract']!.x, z: place['op.extract']!.z, heading: 1.9 },
    };
    const start = starts[st.freeStart] ?? FREE_SPAWN;
    const y = this.world.heightAt(start.x, start.z) + SPAWN_HEIGHT;
    this.configureFlight({
      run: { kind: 'free', task: null, assist: st.freeAssist },
      quad: this.flightBuild(),
      mode: st.freeAssist === 'angle' ? 'angle' : 'acro',
      trainer: st.freeAssist === 'limit' ? 55 : 0,
      easy: st.freeAssist === 'easy',
      rates: st.rates,
      wind: st.freeWind > 0 ? { speed: st.freeWind, heading: 0.6, gust: st.freeWind > 2.8 ? 0.45 : 0.15 } : CALM,
      batteryUsed: 0,
      drain: st.freeBattery,
      spawn: { ...start, y },
    });
    this.view.setPilotPosition(this.pilot.x, this.pilot.y, this.pilot.z);
  }

  private endFlight(): void {
    if (!this.flightActive) return;
    this.flightActive = false;
    // Free flight earns its airframe a little for time in the air. (Operations and lessons are settled when they end.)
    if (this.flightKind === 'free' && this.build) {
      const xp = xpForFreeFlight(this.airborne);
      this.lastAward = xp > 0 ? this.workshop.award(this.build.airframe, xp) : null;
    }
    this.flightKind = null;
    this.session = null;
    this.clearMission();
    this.finishAt = -1;
    this.audio.silence();
    this.view.setLayout(null, false);
    this.view.setMode('chase');
    this.world.windConfig = CALM;
    this.easy = false;
    this.input.climbMode = false;
    this.sendRun(this.leaving());
    this.recorder = null;
    this.replay = null;
    this.leaderboard = null;
  }

  // ------------------------------------------------------------------ frame loop

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const dt = Math.max(0.0005, Math.min(0.1, (now - this.last) / 1000));
    this.last = now;
    this.clock += dt;
    this.fps += (1 / dt - this.fps) * 0.06;

    const inp = this.input.poll(dt);
    // The key or button that starts the motors, pressed during a scene, gets on with it instead.
    if (this.state === 'scene' && (inp.armToggle || inp.reset)) this.scene?.scene.skip();
    this.handleKeys();

    if (this.state === 'flying') this.fly(dt, inp);
    if (this.setupScreen) this.setupScreen.update(dt);
    if (this.state === 'menu' || this.state === 'briefing') this.watchController();

    if (this.state === 'workshop' && this.workshopScreen) {
      this.view.renderBench(dt, this.clock);
      this.workshopScreen.frame();
    } else if (this.state === 'replay' && this.replay) this.drawReplay(dt);
    else if (this.state === 'scene' && this.scene) this.drawScene(dt);
    else if (this.flightActive) this.drawFlight(dt, inp);
    else this.drawAttract(dt);
  };

  private handleKeys(): void {
    const k = this.input;
    if (k.takeKey('KeyF')) this.fullscreen();
    const esc = k.takeKey('Escape');
    const p = k.takeKey('KeyP');
    switch (this.state) {
      case 'flying':
        if (esc || p) this.pause();
        if (k.takeKey('KeyC')) this.cycleCamera();
        break;
      case 'paused':
        if (esc || p) this.resume();
        break;
      // Esc goes back one level: a briefing or debrief to its list, a list to the title.
      case 'mbrief':
        if (esc) this.showOperations();
        else if (p && this.missionDef && !this.missionDef.tutorial) this.showPlan(this.missionDef);
        break;
      case 'plan':
        if (esc && this.missionDef) this.showMissionBriefing(this.missionDef);
        break;
      case 'scene':
        // Any of the keys a pilot would try gets on with it. (Enter and the arm switch are seen to in the frame loop.)
        if (esc || p || k.takeKey('Space')) this.scene?.scene.skip();
        break;
      case 'mdebrief':
        if (esc) this.showOperations();
        break;
      case 'briefing':
      case 'debrief':
      case 'checklist':
        if (esc) this.showSchool();
        break;
      case 'ops':
      case 'school':
      case 'free':
      case 'pilot':
        if (esc) this.showMenu();
        break;
      case 'workshop':
        if (esc && !this.workshopScreen?.escape()) this.showMenu();
        break;
      case 'leaderboard':
        if (esc) this.closeLeaderboard();
        break;
      case 'settings':
      case 'setup':
      case 'info':
        if (esc) this.closeOverlay();
        break;
      case 'replay': {
        const r = this.replay;
        if (esc || !r) this.closeReplay();
        else {
          if (k.takeKey('Space')) this.toggleReplay();
          if (k.takeKey('ArrowLeft')) this.seekReplay(r.time - 5);
          if (k.takeKey('ArrowRight')) this.seekReplay(r.time + 5);
          if (k.takeKey('KeyC')) this.replayView();
        }
        break;
      }
      case 'menu':
        break;
    }
    // Keys that only mean something in flight must not queue up behind a menu.
    if (this.state !== 'flying') k.clearKeys();
  }

  /** Re-draw the menu when a controller appears, disappears or gets set up. */
  private watchController(): void {
    const c = this.controllerStatus();
    const key = `${c.name}|${c.needsSetup}|${c.blocked}|${c.source}`;
    if (key === this.menuKey) return;
    this.menuKey = key;
    if (this.state === 'menu') this.showMenu();
    else if (this.state === 'briefing' && this.lesson) this.showBriefing(this.lesson);
  }

  private cycleCamera(): void {
    this.viewMode = this.viewMode === 'fpv' ? 'chase' : this.viewMode === 'chase' ? 'los' : 'fpv';
    this.view.setMode(this.viewMode);
    this.recorder?.note('view', this.viewMode);
    // First and third person are remembered for the next flight; the view from the ground is not.
    if (this.viewMode !== 'los' && this.settings.camera !== this.viewMode) {
      this.settings.camera = this.viewMode;
      saveSettings(this.store, this.settings);
    }
    this.say(this.viewMode === 'fpv' ? 'First person (FPV)' : this.viewMode === 'chase' ? 'Third person' : 'From the ground: you are standing behind the launch point', 'info', 2);
  }

  private say(text: string, kind: 'good' | 'warn' | 'bad' | 'info', seconds: number): void {
    this.toast = { text, kind };
    this.toastUntil = this.clock + seconds;
  }

  // ------------------------------------------------------------------ flying

  private tryArm(inp: InputFrame): void {
    const refusal = this.quad.arm(inp.sticks);
    if (refusal) {
      this.refusal = refusal.toUpperCase();
      this.refusalUntil = this.clock + 2.5;
      this.audio.beep(220, 0.18);
    } else {
      this.audio.beep(880, 0.08);
    }
  }

  private handleArming(inp: InputFrame): void {
    const quad = this.quad;
    if (inp.armSwitch === null) {
      this.switchSeen = false;
    } else {
      // A switch that is already on when the flight starts must be cycled, as on a real quad.
      if (!this.switchSeen) {
        this.switchSeen = true;
        this.prevArmSwitch = true;
      }
      if (inp.armSwitch && !this.prevArmSwitch) this.tryArm(inp);
      else if (!inp.armSwitch && this.prevArmSwitch && quad.armed) {
        quad.disarm();
        this.audio.beep(440, 0.08);
      }
      this.prevArmSwitch = inp.armSwitch;
    }
    if (inp.armToggle) {
      if (quad.armed) {
        quad.disarm();
        this.audio.beep(440, 0.08);
      } else this.tryArm(inp);
    }
  }

  private fly(dt: number, inp: InputFrame): void {
    const quad = this.quad;
    const session = this.session;
    const mission = this.mission;
    // What the simulation flies on is rounded to 32 bits (sticks) and whole hertz (the rate they arrive at),
    // so that the recording holds exactly those values and the flight can be flown again tick for tick.
    const from = this.debugSticks ?? inp.sticks;
    if (this.debugSticks && !this.debugSendScripted) this.scripted = true;
    const sticks = this.simSticks;
    // Flying itself back on its GPS: the drone's own sticks take the place of the pilot's, and are what is recorded.
    if (mission && mission.rescuing) rescueSticks(quad, mission.def.launch, RESCUE, this.inTheWay);
    const flown = mission && mission.rescuing ? RESCUE : from;
    sticks.roll = Math.fround(flown.roll);
    sticks.pitch = Math.fround(flown.pitch);
    sticks.yaw = Math.fround(flown.yaw);
    sticks.throttle = Math.fround(flown.throttle);
    const inputRate = Math.round(Math.max(20, Math.min(360, this.fps)));
    quad.fc.setInputRate(inputRate);
    const rec = this.recorder;

    if (inp.reset && this.finishAt < 0) {
      this.restartFlight();
      return;
    }
    // A lost drone cannot be armed again; wait for the next one.
    if (!(mission && mission.awaitingRespawn)) this.handleArming(inp);

    rec?.frame(sticks, inputRate);
    const n = this.stepper.advance(dt);
    for (let i = 0; i < n; i++) {
      rec?.beforeTick(quad);
      quad.step(TICK, sticks, this.world);
      rec?.afterTick(quad);
      if (session) session.step(TICK, quad, sticks);
      if (mission) mission.step(TICK, quad, sticks);
      this.history.push(quad.pos, quad.quat);
    }
    if (mission) this.missionEvents(mission);
    if (mission && this.radio) this.radioStep(dt, mission, this.radio);
    if (quad.armed) this.flightTime += dt;
    if (quad.armed && !quad.crashed && !quad.onGround && !quad.supported) this.airborne += dt;
    this.fade = Math.min(1, this.fade + dt * 2.5);

    // ----- crashes
    this.impacts(quad);
    this.wasCrashed = quad.crashed;
    if (quad.crashed && session && session.awaitingRespawn && this.clock - this.crashAt > 1.6) {
      const p = session.respawnPose();
      const used = quad.battery.usedMah;
      this.placeQuad(p.x, p.y, p.z, p.heading, used);
      session.notifyRespawn();
      this.fade = 0;
    }

    // ----- campaign: the next drone, and the end of the operation
    if (mission && mission.awaitingRespawn) {
      if (this.lostAt < 0) this.lostAt = this.clock;
      // With scenes on, a lost drone is watched from outside for a moment before the next is put down.
      if (this.clock - this.lostAt > (this.settings.scenes && this.lossKind !== 'strike' ? 3.2 : 1.8)) {
        const p = mission.respawnPose();
        this.placeQuad(p.x, p.y, p.z, p.heading, 0);
        mission.notifyRespawn();
        this.radio?.cue(mission.ops.dronesLeft <= 1 ? 'lastDrone' : 'fresh');
        this.lossKind = null;
        this.fade = 0;
        this.feedLost = false;
        this.lostAt = -1;
      }
    }
    if (mission && mission.result && this.finishAt < 0) {
      const openBefore = this.workshop.openAirframes();
      this.campaign.record(mission.result);
      const mr = mission.result;
      // The airframe that flew it earns experience; finishing an operation can also open an airframe.
      // (An attempt that did not finish earns for the flying that was done, so starting and leaving is worth nothing.)
      const full = xpForOperation(mr, this.missionDef?.tutorial === true);
      const award = this.workshop.award(this.build?.airframe ?? 'freestyle5', mr.completed ? full : Math.min(full, Math.floor(this.airborne / 2)));
      for (const u of this.workshop.airframesOpenedSince(openBefore)) if (!award.unlocked.some((x) => x.kind === 'airframe' && x.id === u.id)) award.unlocked.push(u);
      this.lastAward = award;
      this.recorder?.finish({ completed: mr.completed, score: mr.score, stars: mr.stars, medal: null, time: mr.time, reason: mr.failReason });
      // Long enough for the last word on the radio to be read.
      this.radio?.cue(mr.completed ? 'won' : 'failed');
      this.finishAt = this.clock + (this.radio ? 3.4 : 2.4);
      if (mission.result.completed) {
        this.audio.beep(1047, 0.12, 0.1);
        this.audio.beep(1568, 0.3, 0.1);
      }
    }
    if (mission && this.finishAt >= 0 && this.clock >= this.finishAt) {
      quad.disarm();
      // An operation that was finished: its best moments again, from outside, before the debrief.
      const run = this.settings.scenes && mission.result?.completed ? this.recorder?.snapshot() : null;
      if (!(run && this.playScene('ending', endingScene(run, mission.def, this.world), run))) this.showMissionDebrief();
      return;
    }

    // ----- end of a lesson run
    if (session && session.result && this.finishAt < 0) {
      const r = session.result;
      this.progress.record(r);
      // Lessons are flown on the reference aircraft; the matching airframe earns the experience.
      const lessonXp = xpForLesson(r.completed ? r.medal : null);
      this.lastAward = this.workshop.award(this.quadKey === 'whoop' ? 'whoop75' : 'freestyle5', r.completed ? lessonXp : Math.min(lessonXp, Math.floor(this.airborne / 2)));
      this.recorder?.finish({ completed: r.completed, score: r.score, stars: null, medal: r.medal, time: r.duration, reason: r.failReason });
      if (r.completed && r.isPersonalBest) this.progress.saveGhost(r.lessonId, session.ghostTrack());
      this.finishAt = this.clock + (r.completed ? 1.3 : 1.9);
      if (r.completed) this.audio.beep(1320, 0.25, 0.1);
    }
    if (this.finishAt >= 0 && this.clock >= this.finishAt) {
      quad.disarm();
      this.showDebrief();
      return;
    }

    // ----- sound
    const listenerDistance = this.viewMode === 'los' ? quad.pos.distanceTo(this.pilot) : 0;
    this.audio.update(quad.motorOmega, quad.params.maxOmega, quad.airspeed, listenerDistance);
    const cell = quad.battery.cellVoltage;
    if (quad.armed && cell < 3.5 && this.clock > this.batteryAlarm) {
      this.batteryAlarm = this.clock + (cell < 3.3 ? 0.8 : 3);
      this.audio.beep(cell < 3.3 ? 1760 : 1175, 0.12, 0.1);
    }
    const msg = session?.hud.message;
    if (msg && msg.kind === 'good' && msg.text !== this.lastGood) this.audio.beep(1568, 0.07, 0.08);
    this.lastGood = msg && msg.kind === 'good' ? msg.text : '';

    if (this.fps < 50) this.lowFpsTime += dt;
    else this.lowFpsTime = Math.max(0, this.lowFpsTime - dt * 2);
    // A low frame rate teaches the wrong timing, so trade detail for speed unless the pilot chose a quality.
    if (this.lowFpsTime > 4 && this.settings.autoQuality && this.settings.quality !== 'low') {
      this.settings.quality = this.settings.quality === 'high' ? 'medium' : 'low';
      this.lowFpsTime = 0;
      this.applySettings(true);
      this.say(`Graphics lowered to ${this.settings.quality} to keep the frame rate up`, 'warn', 4);
    }
  }

  /**
   * Turn what the quad ran into this frame into pictures and sound: dust,
   * sparks, leaves, splashes, the knock itself and a jolt of the picture; and
   * when it is the hit that broke the quad, what the wreck looks like and
   * whether its camera still sends anything.
   */
  private impacts(quad: Quad): void {
    const heardFrom = this.viewMode === 'los' ? quad.pos.distanceTo(this.pilot) : 0;
    let sounded = false;
    for (const e of quad.events) {
      if (e.type === 'brush') {
        this.view.brushFx(e, quad.vel);
        if (this.clock - this.lastRustle > 0.16) {
          this.lastRustle = this.clock;
          this.audio.rustle(e.speed, heardFrom);
        }
        this.glitch = Math.max(this.glitch, Math.min(0.2, 0.04 + e.speed * 0.012));
        this.shake = Math.max(this.shake, Math.min(0.35, e.speed * 0.03));
        continue;
      }
      this.view.impactFx(e, quad.vel);
      this.audio.impact(e.surface, e.speed, e.crash, heardFrom);
      sounded = sounded || e.crash;
      if (e.crash) {
        this.glitch = 1;
        this.shake = Math.max(this.shake, 1);
      } else {
        // A knock that broke nothing still jolts the picture.
        this.glitch = Math.max(this.glitch, Math.min(0.4, e.speed * 0.09));
        this.shake = Math.max(this.shake, Math.min(0.6, e.speed * 0.12));
      }
    }
    quad.events.length = 0;

    if (quad.crashed && !this.wasCrashed) {
      this.crashAt = this.clock;
      const why = quad.crashReason;
      const hit = quad.maxImpact;
      // Crashes that came without a knock of their own (turned over, flat battery) still get a sound.
      if (!sounded && why !== 'battery') this.audio.thud(Math.min(1, 0.35 + hit / 12));
      if (why !== 'battery') this.glitch = 1;
      this.damage = why === 'battery' ? 0 : why === 'water' ? 0.35 : why === 'flipped' ? 0.3 : why === 'tree' ? 0.8 : Math.max(0.45, Math.min(1, 0.4 + hit / 14));
      this.damageSeed = Math.floor(Math.abs(quad.pos.x * 31 + quad.pos.z * 17 + this.clock * 1000)) % 100000;
      // Water gets into everything; the hardest hits break the camera or its transmitter.
      this.crashFeedLost = why === 'water' || ((why === 'obstacle' || why === 'ground' || why === 'tree') && hit > FEED_KILL_IMPACT);
      this.crashFeedAt = this.clock + (why === 'water' ? 0.9 : 0.3);
    }
    if (!quad.crashed) {
      // A fresh quad on the pad.
      this.damage = 0;
      this.crashFeedLost = false;
    }
  }

  /** Turn what happened in the operation this frame into pictures, sound and messages. */
  private missionEvents(mission: MissionSession): void {
    const quad = this.quad;
    for (const e of mission.events) {
      switch (e.type) {
        case 'explosion': {
          // A big blast leaves the target burning.
          this.view.explode(e.x, e.y, e.z, e.big, e.big);
          const d = Math.hypot(e.x - quad.pos.x, e.y - quad.pos.y, e.z - quad.pos.z);
          this.audio.boom(d);
          this.shake = Math.max(this.shake, Math.max(0, 1 - d / 90) * (e.big ? 1 : 0.6));
          break;
        }
        case 'tagged':
          this.recorder?.note('marked', e.id);
          this.audio.beep(1568, 0.1, 0.1);
          this.radioProgress++;
          this.radio?.cue('marked');
          break;
        case 'checkpoint':
          this.recorder?.note('checkpoint', e.index);
          this.audio.beep(1320, 0.06, 0.08);
          this.radioProgress++;
          this.radio?.cue('checkpoint');
          break;
        case 'delivered':
          this.recorder?.note('delivered', e.index);
          this.audio.beep(1175, 0.14, 0.1);
          this.radioProgress++;
          this.radio?.cue('delivered');
          break;
        case 'score':
          this.say(`+${e.points}  ${e.text}`, 'good', 1.8);
          break;
        case 'spotted':
          this.recorder?.note('spotted');
          // Kestrel says it, this time and every time after (the radio watches the sentries itself).
          this.audio.beep(440, 0.25, 0.12);
          break;
        case 'stage':
          this.recorder?.note('stage', e.index);
          this.radioProgress++;
          this.radio?.cue('stage', e.index);
          this.say(mission.hud.objectiveText, 'info', 3);
          this.audio.beep(988, 0.1, 0.1);
          break;
        case 'rescue':
          // Marked in the recording: between these two notes the sticks are the drone's, not the pilot's.
          this.recorder?.note('rescue', e.on ? 'on' : 'off');
          this.audio.beep(e.on ? 440 : 880, 0.18, 0.1);
          this.radio?.cue(e.on ? 'rescue' : 'rescueOff');
          break;
        case 'droneLost':
          this.recorder?.note('lost', e.reason);
          this.lossKind = e.reason;
          if (e.reason !== 'strike') this.radio?.cue(e.reason === 'crash' ? 'lostCrash' : e.reason === 'jammed' ? 'lostJammed' : e.reason === 'shotDown' ? 'lostShot' : 'lostBattery');
          this.lostAt = this.clock;
          // A drone that is destroyed or jammed sends no more picture.
          this.feedLost = e.reason === 'strike' || e.reason === 'shotDown' || e.reason === 'jammed';
          quad.disarm();
          if (e.reason !== 'strike') this.say((e.reason === 'crash' && quad.crashReason && CRASH_LOSS_TEXT[quad.crashReason]) || LOSS_TEXT[e.reason], 'bad', 2.5);
          break;
      }
    }
    mission.events.length = 0;
  }

  /**
   * How much distance from the pilot's station spoils the picture, 0 to 1. A
   * rule of the game: clear out to the link's range, then worse. An analog
   * picture gets noisier over a long way; a digital one holds and then goes
   * quickly. A directional aerial at the station reaches further the way the
   * drone was launched and less far behind.
   */
  private rangeNoise(pos: { x: number; y: number; z: number }): number {
    const link = this.build?.link;
    const dx = pos.x - this.pilot.x;
    const dz = pos.z - this.pilot.z;
    const d = Math.hypot(dx, pos.y - this.pilot.y, dz);
    if (!link) return Math.max(0, Math.min(1, (d - 320) / 480)) * 0.8;
    let range = link.range;
    if (link.rangeBehind < link.range) {
      // Ahead of the station is the way the drone faced on the pad.
      const flat = Math.hypot(dx, dz);
      const ahead = flat > 1 ? (dx * -Math.sin(this.launchHeading) + dz * -Math.cos(this.launchHeading)) / flat : 1;
      const k = Math.max(0, Math.min(1, (ahead + 0.2) / 0.7));
      range = link.rangeBehind + (link.range - link.rangeBehind) * k * k * (3 - 2 * k);
    }
    return link.digital ? Math.max(0, Math.min(1, (d - range) / (0.4 * range))) * 0.9 : Math.max(0, Math.min(1, (d - range) / (1.5 * range))) * 0.8;
  }

  /** Something a returning drone must not fly into at or near this point: the ground, a wall, a roof, a tree. */
  private readonly inTheWay = (x: number, y: number, z: number): boolean => {
    const w = this.world;
    if (y < w.heightAt(x, z) + 2) return true;
    if (w.collide(x, y, z, 1.6, RESCUE_HIT, true)) return true;
    return w.foliage(x, y, z, 1.6, RESCUE_LEAF);
  };

  /** Is the ground between the pilot and the quad? Checked a few times a second. */
  private terrainBlocksLink(): boolean {
    const a = this.pilot;
    const b = this.quad.pos;
    for (let i = 1; i < 14; i++) {
      const t = i / 14;
      const x = a.x + (b.x - a.x) * t;
      const z = a.z + (b.z - a.z) * t;
      if (this.world.heightAt(x, z) > a.y + (b.y - a.y) * t + 0.5) return true;
    }
    return false;
  }

  private statusLine(inp: InputFrame): void {
    const quad = this.quad;
    const hf = this.hf;
    const result = this.session?.result;
    const ops = this.mission?.result;
    if (result) {
      hf.status = result.completed ? 'RUN COMPLETE' : (result.failReason ?? 'RUN ENDED').toUpperCase();
      hf.statusKind = result.completed ? 'info' : 'warn';
    } else if (ops) {
      hf.status = ops.completed ? 'OPERATION COMPLETE' : (ops.failReason ?? 'OPERATION FAILED').toUpperCase();
      hf.statusKind = ops.completed ? 'info' : 'warn';
    } else if (this.mission?.awaitingRespawn) {
      hf.status = this.feedLost ? 'NO SIGNAL\nNEXT DRONE LAUNCHING' : 'DRONE LOST\nNEXT DRONE LAUNCHING';
      hf.statusKind = 'warn';
    } else if (quad.crashed) {
      const why = quad.crashReason === 'battery' ? 'BATTERY EMPTY' : quad.crashReason === 'water' ? 'IN THE WATER' : quad.crashReason === 'tree' ? 'HIT A TREE' : 'CRASHED';
      hf.status = this.session?.awaitingRespawn ? why : `${why}\n${inp.source === 'keyboard' ? 'R' : 'RESET'} TO GO AGAIN`;
      hf.statusKind = 'bad';
    } else if (this.clock < this.refusalUntil) {
      hf.status = `CANNOT ARM\n${this.refusal}`;
      hf.statusKind = 'warn';
    } else if (!quad.armed) {
      if (inp.armSwitch === true) hf.status = 'ARM SWITCH IS ON\nSWITCH IT OFF FIRST';
      else if (this.easy) hf.status = inp.armSwitch === false ? 'MOTORS OFF\nARM SWITCH TO START' : `MOTORS OFF\n${inp.source === 'keyboard' ? 'PRESS ENTER' : 'PRESS ARM'} TO START`;
      else hf.status = inp.armSwitch === false ? 'DISARMED\nTHROTTLE DOWN, THEN ARM SWITCH' : `DISARMED\nTHROTTLE DOWN, THEN ${inp.source === 'keyboard' ? 'ENTER' : 'ARM'}`;
      hf.statusKind = 'info';
    } else if (quad.battery.cellVoltage < 3.3) {
      hf.status = 'LAND NOW';
      hf.statusKind = 'bad';
    } else if (quad.battery.cellVoltage < 3.5) {
      hf.status = 'LOW BATTERY';
      hf.statusKind = 'warn';
    } else {
      hf.status = '';
      hf.statusKind = 'info';
    }
  }

  /** The tutorial: tell its coach what the drone is doing and show the instruction it picks. */
  private updateCoach(inp: InputFrame): void {
    const coach = this.coach;
    const mission = this.mission;
    if (!coach || !mission) {
      this.hud.setCoach(null);
      return;
    }
    const quad = this.quad;
    const def = mission.def;
    const c = this.coachState;
    const stage = def.stages[mission.hud.objectiveIndex];
    c.armed = quad.armed;
    c.onGround = quad.onGround;
    c.agl = quad.agl;
    c.holding = Math.abs((this.debugSticks ?? inp.sticks).throttle - 0.5) <= ALT_HOLD_DEADBAND;
    c.returning = stage?.type === 'return';
    c.complete = mission.result !== null && mission.result.completed;
    c.lost = mission.awaitingRespawn;
    c.padDistance = Math.hypot(quad.pos.x - def.launch.x, quad.pos.z - def.launch.z);
    const gate = stage?.type === 'route' ? mission.layout.gates[mission.hud.activeGate] : undefined;
    // The tutorial's markers are the first gates of the layout, so the active gate's index is how many are done.
    c.checkpointsDone = c.returning || c.complete ? mission.layout.gates.length : Math.max(0, mission.hud.activeGate);
    if (gate) {
      // Angle from the nose to the marker: positive when it is to the right.
      this.aimDir.set(0, 0, -1).applyQuaternion(quad.quat);
      const fx = this.aimDir.x;
      const fz = this.aimDir.z;
      const tx = gate.cx - quad.pos.x;
      const tz = gate.cz - quad.pos.z;
      c.bearing = (Math.atan2(tx * -fz + tz * fx, tx * fx + tz * fz) * 180) / Math.PI;
    } else c.bearing = null;
    if (coach.update(this.fs.dt, c) && coach.step !== 'arm' && coach.step !== 'lost') this.audio.beep(1320, 0.07, 0.07);
    // A failed tutorial (out of drones or time) has nothing left to teach on this run.
    if (mission.result && !mission.result.completed) this.hud.setCoach(null);
    else this.hud.setCoach(coach.view(inp.source, inp.armSwitch !== null));
  }

  /**
   * Put HUD marker `i` on a point in the world, or pin it to the edge of the
   * view in the direction the pilot must turn. `edge` false hides it instead
   * when it is off screen.
   */
  private marker(i: number, target: Vec3 | null, kind = 'target', text = '', progress = 0, edge = true): void {
    if (!target) {
      this.hud.setMarker(i, false);
      return;
    }
    const p = this.proj;
    this.view.project(target.x, target.y, target.z, p);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const m = 34;
    const on = p.visible && p.x >= m && p.x <= w - m && p.y >= m && p.y <= h - m;
    let x = p.x;
    let y = p.y;
    if (!on) {
      if (!edge) {
        this.hud.setMarker(i, false);
        return;
      }
      const dx = x - w / 2;
      const dy = y - h / 2;
      const k = Math.min((w / 2 - m) / Math.max(1e-6, Math.abs(dx)), (h / 2 - m) / Math.max(1e-6, Math.abs(dy)));
      x = w / 2 + dx * k;
      y = h / 2 + dy * k;
    }
    const q = this.quad.pos;
    const d = Math.hypot(target.x - q.x, target.y - q.y, target.z - q.z);
    const dist = `${d < 10 ? d.toFixed(1) : Math.round(d)} m`;
    this.hud.setMarker(i, true, x, y, on, text ? `${text}  ${dist}` : dist, kind, progress);
  }

  private drawFlight(dt: number, inp: InputFrame): void {
    const quad = this.quad;
    const session = this.session;
    const mission = this.mission;
    const fs = this.fs;
    const flying = this.state === 'flying';
    const fpv = this.viewMode === 'fpv';

    // The newest tick is up to one tick ahead of "now"; a video delay looks further back still.
    // (A build's video link adds its own lateness over the 15 ms of the analog link the game has always had.)
    const link = this.build?.link ?? null;
    const delayTicks = fpv ? Math.min(80, Math.max(0, this.settings.linkDelay) + (link ? Math.max(0, Math.round(link.delayMs - 15)) : 0)) : 0;
    this.history.sample(1 - this.stepper.alpha + delayTicks, fs.pos, fs.quat);

    // Video link quality: the lesson's own setting, plus range and terrain between pilot and quad.
    this.occlusionCheck -= dt;
    let blocked = this.occlusion > 0.5;
    if (this.occlusionCheck <= 0) {
      this.occlusionCheck = 0.15;
      blocked = this.terrainBlocksLink();
    }
    this.occlusion += ((blocked ? 1 : 0) - this.occlusion) * (1 - Math.exp(-dt * 5));
    const base = this.lesson?.setup.linkNoise ?? 0;
    fs.linkNoise = Math.min(1, base * (0.8 + 0.2 * Math.sin(this.clock * 1.7)) + this.rangeNoise(quad.pos) + this.occlusion * 0.45);
    // Jammers eat the picture; a destroyed drone sends none at all.
    if (mission) fs.linkNoise = Math.max(fs.linkNoise, (1 - mission.ops.signal) * 0.95);
    if (this.feedLost) fs.linkNoise = 1;
    // A knock tears the picture for a moment. A wreck sends a damaged picture, or none at all.
    const wrecked = quad.crashed && quad.crashReason !== 'battery';
    if (wrecked) fs.linkNoise = Math.max(fs.linkNoise, 0.2);
    fs.linkNoise = Math.max(fs.linkNoise, this.glitch);
    if (wrecked && this.crashFeedLost && this.clock >= this.crashFeedAt) fs.linkNoise = 1;
    this.glitch = Math.max(0, this.glitch - dt * (this.glitch > 0.5 ? 2.6 : 1.4));
    // Broken props on the wreck, and a thin smoke from it once it has stopped moving (not under water).
    const smoking = wrecked && quad.crashReason !== 'water' && quad.crashReason !== 'flipped' && quad.submerged === 0 && this.clock - this.crashAt > 0.5;
    this.view.setCrashLook(quad.crashed ? this.damage : 0, this.damageSeed, smoking);
    fs.shake = this.shake;
    this.shake = Math.max(0, this.shake - dt * 1.5);

    fs.propAngle = quad.propAngle;
    fs.motorOmega = quad.motorOmega;
    fs.armed = quad.armed;
    fs.time = this.clock;
    fs.dt = dt;
    fs.fade = flying ? this.fade : 1;
    fs.course = session ? session.hud : mission ? mission.hud : null;
    fs.wind = this.world.windConfig;
    fs.ghost = session && session.ghostPose(this.ghostPos, this.ghostQuat) ? this.ghost : null;
    // A lost drone, with scenes on: a moment of what its own camera last sent, then it is seen from outside until the next is put down.
    // (Not one that was flown into its target: nothing of a strike is shown again.)
    if (mission && mission.awaitingRespawn && this.settings.scenes && this.lossKind && this.lossKind !== 'strike' && this.lostAt >= 0 && this.clock - this.lostAt > 0.6) {
      const c = this.cineCam;
      lostCamera(this.world, fs.pos, this.clock - this.lostAt, c.pos);
      c.look.x = fs.pos.x;
      c.look.y = fs.pos.y;
      c.look.z = fs.pos.z;
      c.fov = 40;
      fs.cine = c;
      fs.linkNoise = 0;
    } else fs.cine = null;
    this.view.render(fs);

    if (!flying) return;

    // ----- HUD
    const hf = this.hf;
    hf.fpv = fpv;
    hf.aim = null;
    if (this.viewMode === 'chase') {
      // Where the drone's own camera points, 40 m out: that is what marks a target.
      const tilt = (this.settings.cameraTilt * Math.PI) / 180;
      this.aimDir.set(0, Math.sin(tilt), -Math.cos(tilt)).applyQuaternion(fs.quat);
      const p = this.proj;
      this.view.project(fs.pos.x + this.aimDir.x * 40, fs.pos.y + this.aimDir.y * 40, fs.pos.z + this.aimDir.z * 40, p);
      if (p.visible && p.x > 0 && p.x < window.innerWidth && p.y > 0 && p.y < window.innerHeight) {
        this.aimPoint.x = p.x;
        this.aimPoint.y = p.y;
        hf.aim = this.aimPoint;
      }
    }
    this.statusLine(inp);
    hf.volts = quad.battery.displayVoltage;
    hf.cellVolts = quad.battery.cellVoltage;
    hf.mah = quad.battery.usedMah - this.batteryUsedAtStart;
    hf.timer = this.flightTime;
    hf.throttle = quad.armed ? quad.fc.throttleOut : 0;
    hf.altitude = Math.max(0, quad.agl);
    hf.speed = Math.hypot(quad.vel.x, quad.vel.z);
    const cfg = quad.fc.config;
    if (cfg.altHold) {
      const d = inp.sticks.throttle - 0.5;
      hf.modeText = !quad.armed ? 'EASY' : quad.fc.landed ? 'EASY  ON THE GROUND' : d > ALT_HOLD_DEADBAND ? 'EASY  CLIMB' : d < -ALT_HOLD_DEADBAND ? 'EASY  DESCEND' : 'EASY  HOLD';
    } else hf.modeText = cfg.mode === 'acro' ? (cfg.acroTrainerLimit > 0 ? `ACRO  LIMIT ${cfg.acroTrainerLimit}` : 'ACRO') : cfg.mode.toUpperCase();
    hf.showSticks = this.settings.showSticks;
    hf.fps = this.fps;
    hf.lowFps = this.lowFpsTime > 3;
    hf.task = session ? session.hud : mission ? mission.hud : null;
    hf.countCrashes = mission === null;
    const sm = session?.hud.message ?? null;
    if (this.toast && this.clock > this.toastUntil) this.toast = null;
    // In an operation the game's own messages (points, warnings) come first.
    hf.toast = mission ? (this.toast ?? mission.hud.message) : sm ? sm : this.toast;
    this.hud.update(hf);
    this.hud.updateOps(mission && !mission.result ? mission.ops : null);
    if (mission) {
      // Which way the nose points over the ground, for the arrow on the small map.
      const q = this.quad.quat;
      this.hud.updateMap(this.quad.pos.x, this.quad.pos.z, Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)));
    }
    this.updateCoach(inp);

    if (mission) {
      const list: OpsMarker[] = mission.result || mission.awaitingRespawn ? [] : mission.ops.markers;
      for (let i = 0; i < MAX_MARKERS; i++) {
        const mk = list[i];
        if (mk) this.marker(i, mk, mk.kind, mk.label, mk.progress);
        else this.hud.setMarker(i, false);
      }
    } else {
      const guides = this.lesson?.setup.guides === true;
      this.marker(0, guides && session ? session.hud.target : null);
      this.marker(1, guides && session ? session.hud.nextTarget : null, 'next', '', 0, false);
      for (let i = 2; i < MAX_MARKERS; i++) this.hud.setMarker(i, false);
    }

    const hintKey = `${inp.source}|${inp.armSwitch !== null}|${this.easy}`;
    if (hintKey !== this.lastHintKey) {
      this.lastHintKey = hintKey;
      if (inp.source === 'keyboard' && this.easy) {
        this.hud.setHint([
          ['W S', 'up / down'],
          ['A D', 'turn'],
          ['Arrows', 'fly'],
          ['Shift', 'faster'],
          ['Enter', 'motors'],
          ['R', 'reset'],
          ['C', 'view'],
          ['Esc', 'pause'],
        ]);
      } else if (inp.source === 'keyboard') {
        this.hud.setHint([
          ['W S', 'throttle'],
          ['A D', 'yaw'],
          ['Arrows', 'pitch and roll'],
          ['Shift', 'full stick'],
          ['Enter', 'arm'],
          ['R', 'reset'],
          ['C', 'camera'],
          ['Esc', 'pause'],
        ]);
      } else {
        this.hud.setHint([
          [inp.armSwitch !== null ? 'Arm switch' : inp.source === 'gamepad' ? 'A / Enter' : 'Enter', 'arm'],
          [inp.source === 'gamepad' ? 'Y / R' : 'R', 'reset'],
          ['C', 'camera'],
          ['Esc', 'pause'],
        ]);
      }
    }
  }

  /** Behind the menus: the quad flies a slow circle over the field. */
  private drawAttract(dt: number): void {
    const fs = this.fs;
    const t = this.clock;
    // A slow circle over the ruined village.
    const a = t * 0.085;
    const r = 78;
    const x = -232 + r * Math.cos(a);
    const z = -262 + r * Math.sin(a);
    fs.pos.set(x, this.world.heightAt(x, z) + 24 + 2 * Math.sin(t * 0.3), z);
    // Heading along the direction of travel, banked into the turn.
    this.euler.set(-0.1, Math.PI - a, -0.2, 'YXZ');
    fs.quat.setFromEuler(this.euler);
    for (let i = 0; i < 4; i++) this.attractAngles[i] = (this.attractAngles[i]! + dt * 1700) % (Math.PI * 2);
    fs.propAngle = this.attractAngles;
    fs.motorOmega = this.attractOmega;
    fs.armed = true;
    fs.time = t;
    fs.dt = dt;
    fs.linkNoise = 0;
    fs.fade = 1;
    fs.course = null;
    fs.wind = CALM;
    fs.ghost = null;
    this.view.render(fs);
  }

  // ------------------------------------------------------------------ hooks for automated checks

  /** When set, these replace the pilot's sticks (used by the browser test that flies a lesson). */
  debugSticks: Sticks | null = null;
  /** Flights driven by the test hooks are never sent, unless a test of the sending itself sets this. */
  debugSendScripted = false;

  get debugUpload(): unknown {
    return { pilot: this.callsign, runSent: this.runSent, scripted: this.scripted, ...this.uploader.status };
  }

  debugArm(on: boolean): string | null {
    if (!on) {
      this.quad.disarm();
      return null;
    }
    return this.quad.arm(this.debugSticks ?? this.input.frame.sticks);
  }

  get debugQuad(): { agl: number; vy: number; onGround: boolean; armed: boolean; x: number; z: number; load: number } {
    const q = this.quad;
    return { agl: q.agl, vy: q.vel.y, onGround: q.onGround, armed: q.armed, x: q.pos.x, z: q.pos.z, load: q.load };
  }

  get debugResult(): unknown {
    return this.session ? this.session.result : null;
  }

  /** Open the workshop. With an airframe, switch to it first (given enough experience to have it, if `xp` is set). */
  debugWorkshop(airframe?: AirframeId, xp = 0): void {
    if (xp > 0) for (const id of Object.keys(AIRFRAMES) as AirframeId[]) this.workshop.award(id, xp);
    if (airframe) this.workshop.setAirframe(airframe);
    this.showWorkshop();
  }

  /** Put any build on the bench, whatever is unlocked: for looking at the model. */
  debugBench(airframe: AirframeId, parts: Partial<Loadout> | null, focus: SlotId | null = null, finish: string | null = null): Build {
    if (this.state !== 'workshop') this.showWorkshop();
    const build = buildQuad(airframe, parts, finish);
    this.view.benchShow(build.params, build.look);
    this.view.benchFocus(focus);
    return build;
  }

  /** Free flight on any build, whatever is unlocked: for test-flying every airframe. Null goes back to the bench's build. */
  debugTestFlight(airframe: AirframeId | null, parts: Partial<Loadout> | null = null): string | null {
    this.forcedBuild = airframe ? buildQuad(airframe, parts) : null;
    if (!airframe) return null;
    this.freeFrom = 'free';
    this.startFree();
    return this.forcedBuild?.code ?? null;
  }

  /** Fit parts to the active airframe's current build, as the workshop screen would (locked parts are refused). Returns the build that will be flown. */
  debugEquip(parts: Partial<Loadout>): { code: string; mass: number; parts: Loadout; posHold: boolean; range: number } {
    const id = this.workshop.airframe;
    for (const [slot, part] of Object.entries(parts)) this.workshop.equip(id, slot as SlotId, part);
    const b = this.workshop.build();
    return { code: b.code, mass: b.params.mass, parts: b.parts, posHold: b.features.posHold, range: b.link.range };
  }

  /** What the last flight earned its airframe. */
  get debugLastAward(): XpAward | null {
    return this.lastAward;
  }

  /** Give the active airframe experience, as a flight would. */
  debugAward(xp: number): XpAward {
    this.lastAward = this.workshop.award(this.workshop.airframe, xp);
    return this.lastAward;
  }

  /** Call the operation or lesson under way off, as leaving it would, but stay for its after-action screen. */
  debugCallOff(): void {
    this.mission?.abort('Called off');
    this.session?.abort('Left the lesson');
  }

  /** Open an operation's briefing. */
  debugBriefing(id: string): void {
    const m = this.missions.find((q) => q.id === id);
    if (m) this.showMissionBriefing(m);
  }

  /** Start a lesson, an operation or free flight directly (used by the browser checks). */
  debugStart(id: string | null): void {
    const l = id ? lessonById(id) : undefined;
    const m = id ? this.missions.find((q) => q.id === id) : undefined;
    if (l) this.startLesson(l);
    else if (m) this.startMission(m, false);
    else this.startFree();
  }

  /** Put the quad in the air at a point, armed and hovering, facing `headingDeg` with the nose `pitchDeg` up. */
  debugTeleport(x: number, agl: number, z: number, headingDeg: number, pitchDeg = 0): void {
    const q = this.quad;
    q.reset(x, this.world.heightAt(x, z) + agl, z, (headingDeg * Math.PI) / 180);
    q.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (pitchDeg * Math.PI) / 180));
    q.armed = true;
    q.motorOmega.fill(Math.sqrt((q.params.mass * 9.80665) / 4 / (q.params.maxThrust / q.params.maxOmega ** 2)));
    q.fc.engageAirmode();
    // A quad moved by hand: the recording still shows what happened, but cannot be flown again from its controls.
    this.recorder?.markInexact();
    if (!this.debugSendScripted) this.scripted = true;
    this.history.reset(q.pos, q.quat);
  }

  /** The recording of the current flight, in numbers (used by the browser checks). */
  get debugRun(): unknown {
    const rec = this.recorder;
    if (!rec) return null;
    const run = rec.snapshot();
    return {
      header: run.header,
      controls: run.controls.count,
      states: run.state.count,
      events: run.events,
      bytes: encodeRun(run).byteLength,
    };
  }

  /**
   * Fly the current recording again from its controls, in this world, and report how far the result is
   * from the quad as it is now. 0 means the recording captured everything that drove the flight.
   */
  get debugReflyError(): number | null {
    const rec = this.recorder;
    if (!rec) return null;
    const run = rec.snapshot();
    if (run.header.inexact) return null;
    const again = refly(run, this.world, this.quad.params);
    const q = this.quad;
    return Math.max(
      Math.abs(again.pos.x - q.pos.x),
      Math.abs(again.pos.y - q.pos.y),
      Math.abs(again.pos.z - q.pos.z),
      Math.abs(again.vel.x - q.vel.x),
      Math.abs(again.vel.y - q.vel.y),
      Math.abs(again.vel.z - q.vel.z),
      Math.abs(again.quat.w - q.quat.w),
      Math.abs(again.battery.usedMah - q.battery.usedMah),
      again.armed === q.armed && again.crashed === q.crashed ? 0 : 1,
    );
  }

  get debugReplay(): unknown {
    const r = this.replay;
    return r ? { time: r.time, playing: r.playing, speed: r.speed, view: r.view, duration: runSeconds(r.run), x: this.replaySample.x, y: this.replaySample.y, z: this.replaySample.z } : null;
  }

  /** The cut scene being played, if any. */
  get debugScene(): unknown {
    const s = this.scene;
    return s ? { kind: s.kind, shot: s.shot, shots: s.scene.shots.map((q) => ({ kind: q.kind, seconds: q.seconds, caption: q.caption ?? null, title: q.title?.title ?? null })), seconds: s.scene.seconds, done: s.scene.done } : null;
  }

  /** Play the ending scene of the flight so far, as if the operation had just been finished. Returns how many shots it has. */
  debugEnding(): number {
    const run = this.recorder?.snapshot();
    if (!run || !this.mission) return 0;
    const shots = endingScene(run, this.mission.def, this.world);
    this.playScene('ending', shots, run);
    return shots.length;
  }

  /** Open the plan screen of an operation. */
  debugPlan(id: string): void {
    const def = this.missions.find((m) => m.id === id);
    if (def) this.showPlan(def);
  }

  /** The plan as it stands (on the plan screen, or of the operation being flown) and what it costs. */
  get debugPlanState(): unknown {
    const def = this.missionDef;
    const plan = this.planScreen?.current ?? this.plan;
    if (!def || !plan) return null;
    const s = this.planScreen ? planStats(def, plan, this.world, this.planCraft(def).craft) : this.plannedStats;
    return { plan, launch: planDef(def, plan).launch, stats: s ? { length: s.length, seconds: s.seconds, battery: s.battery, seen: s.seenSeconds, exposure: s.exposure, shotAt: s.shotAt, blocked: s.blockedMetres, jammed: s.jammedSeconds } : null, seenSeconds: this.seenSeconds };
  }

  /** Everything said on the radio in this operation so far. */
  get debugRadio(): unknown {
    return this.radio ? this.radio.log.map((l) => ({ ...l })) : null;
  }

  get debugMission(): unknown {
    const m = this.mission;
    if (!m) return null;
    return {
      stage: m.hud.objectiveIndex,
      text: m.hud.objectiveText,
      progress: m.hud.progressText,
      score: m.ops.score,
      drones: m.ops.dronesLeft,
      exposure: m.ops.exposure,
      seen: m.ops.seen,
      signal: m.ops.signal,
      rescuing: m.rescuing,
      jammers: m.def.jammers,
      awaiting: m.awaitingRespawn,
      targets: m.targets.map((t) => ({ id: t.def.id, kind: t.def.kind, x: t.x, y: t.y, z: t.z, heading: t.heading, done: t.done, progress: t.progress })),
      gates: m.layout.gates.map((g) => ({ x: g.cx, y: g.cy, z: g.cz, ground: g.ground })),
      launch: m.layout.spawn,
      lookouts: m.def.lookouts,
      result: m.result,
    };
  }

  get debugState(): { state: State; armed: boolean; crashed: boolean; agl: number; fps: number; phase: string | null } {
    return {
      state: this.state,
      armed: this.quad.armed,
      crashed: this.quad.crashed,
      agl: this.quad.agl,
      fps: this.fps,
      phase: this.session ? this.session.hud.phase : null,
    };
  }
}

function boot(): void {
  const canvas = document.getElementById('view') as HTMLCanvasElement;
  try {
    const game = new Game(canvas);
    (window as unknown as { __sticktime: Game }).__sticktime = game;
  } catch (err) {
    const ui = document.getElementById('ui');
    if (ui) {
      const box = document.createElement('div');
      box.className = 'screen centered';
      const card = document.createElement('div');
      card.className = 'card';
      const title = document.createElement('h2');
      title.textContent = 'The 3D view could not start';
      const body = document.createElement('p');
      body.textContent = 'Sticktime needs WebGL 2. Try a current version of Chrome, Edge, Firefox or Safari, and check that hardware acceleration is switched on in the browser settings.';
      const detail = document.createElement('p');
      detail.className = 'note plain';
      detail.textContent = err instanceof Error ? err.message : String(err);
      card.append(title, body, detail);
      box.append(card);
      ui.append(box);
    }
    console.error(err);
  }
}

boot();
