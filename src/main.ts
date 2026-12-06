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
import { loadSettings, safeStorage, saveSettings, type Settings } from './game/settings';
import { InputManager, type InputFrame } from './input/manager';
import { GameView, type FrameState, type ViewMode } from './render/view';
import type { FlightMode, Sticks } from './sim/controller';
import { addSceneryColliders, buildScenery } from './sim/map';
import { QUAD_PRESETS, type QuadParams } from './sim/params';
import { Quad } from './sim/quad';
import type { RatesProfile } from './sim/rates';
import { FixedStepper } from './sim/stepper';
import { World, type WindConfig } from './sim/world';
import { addLayoutColliders, LESSONS, lessonById, nextLesson, ProgressStore, Session, SPAWN_HEIGHT } from './training';
import type { LessonDef, Vec3 } from './training/types';
import { Hud, type HudFrame } from './ui/hud';
import {
  briefingScreen,
  checklistScreen,
  debriefScreen,
  freeFlightScreen,
  menuScreen,
  pauseScreen,
  settingsScreen,
  SetupScreen,
  type ControllerStatus,
} from './ui/screens';

const TICK = 0.001;
const HISTORY = 96;
const FREE_SPAWN = { x: 0, z: 40, heading: 0 };
const CALM: WindConfig = { speed: 0, heading: 0, gust: 0 };

type State = 'menu' | 'briefing' | 'free' | 'flying' | 'paused' | 'debrief' | 'settings' | 'setup' | 'checklist';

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
  private readonly world = new World();
  private readonly scenery = buildScenery(this.world);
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
  private viewMode: ViewMode = 'fpv';
  private readonly pilot = new THREE.Vector3();
  private flightTime = 0;
  private fade = 1;
  private prevArmSwitch = true;
  private switchSeen = false;
  private refusal = '';
  private refusalUntil = 0;
  private wasCrashed = false;
  private crashAt = 0;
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
  };
  private readonly hf: HudFrame = {
    fpv: true,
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
    toast: null,
  };

  constructor(canvas: HTMLCanvasElement) {
    addSceneryColliders(this.world, this.scenery);
    const params = QUAD_PRESETS[this.quadKey]!;
    this.quad = new Quad(params);
    this.view = new GameView(canvas, this.world, this.scenery, params, this.settings.quality);
    this.appliedQuality = this.settings.quality;
    this.hud = new Hud(this.ui);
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

    this.showMenu();
    requestAnimationFrame((t) => {
      this.last = t;
      requestAnimationFrame(this.frame);
    });
  }

  // ------------------------------------------------------------------ screens

  private setScreen(el: HTMLElement | null): void {
    if (this.screen) this.screen.remove();
    this.screen = el;
    this.setupScreen = null;
    if (el) {
      this.ui.append(el);
      const first = el.querySelector<HTMLElement>('.btn.primary:not([disabled])');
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
    this.endFlight();
    this.state = 'menu';
    const c = this.controllerStatus();
    this.menuKey = `${c.name}|${c.needsSetup}|${c.blocked}|${c.source}`;
    this.setScreen(
      menuScreen(this.progress, c, this.nextUp() ?? this.firstUnpassed(), {
        lesson: (l) => this.showBriefing(l),
        freeFlight: () => this.showFree(),
        setup: () => this.showSetup('menu'),
        settings: () => this.showSettings('menu'),
        checklist: () => this.showChecklist(),
        fullscreen: () => this.fullscreen(),
      }),
    );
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
        back: () => this.showMenu(),
        setup: () => this.showSetup('menu'),
      }),
    );
  }

  private showFree(): void {
    this.endFlight();
    this.state = 'free';
    this.setScreen(
      freeFlightScreen(this.settings, {
        changed: () => this.applySettings(true),
        fly: () => this.startFree(),
        back: () => this.showMenu(),
      }),
    );
  }

  private showSettings(from: 'menu' | 'paused'): void {
    this.returnTo = from;
    this.state = 'settings';
    this.setScreen(
      settingsScreen(this.settings, {
        changed: () => this.applySettings(true),
        close: () => this.closeOverlay(),
        resetProgress: () => this.progress.reset(),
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
    this.setScreen(checklistScreen({ back: () => this.showMenu() }));
  }

  private closeOverlay(): void {
    if (this.returnTo === 'paused' && this.flightActive) this.pause();
    else this.showMenu();
  }

  private pause(): void {
    if (!this.flightActive) return;
    this.state = 'paused';
    this.audio.silence();
    this.setScreen(
      pauseScreen(this.lesson ? this.lesson.title : 'Free flight', this.lesson !== null, {
        resume: () => this.resume(),
        restart: () => (this.lesson ? this.startLesson(this.lesson) : this.startFree()),
        settings: () => this.showSettings('paused'),
        setup: () => this.showSetup('paused'),
        quit: () => {
          this.session?.abort('Left the lesson');
          this.showMenu();
        },
      }),
    );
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
    const next = nextLesson(l.id) ?? null;
    this.setScreen(
      debriefScreen(s.result, l, next, next !== null && this.progress.isUnlocked(next), {
        again: () => this.startLesson(l),
        next: () => (next ? this.showBriefing(next) : this.showMenu()),
        menu: () => this.showMenu(),
      }),
    );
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
    this.audio.setVolume(s.volume);
    this.audio.setMuted(!s.sound);
    if (this.flightActive && !this.lessonRates) this.quad.fc.config.rates = s.rates;
    if (this.flightActive) this.quad.fc.config.throttleLimit = s.throttleLimit / 100;
    if (save) saveSettings(this.store, s);
  }

  // ------------------------------------------------------------------ starting and ending flights

  private configureFlight(o: {
    quad: string;
    mode: FlightMode;
    trainer: number;
    rates: RatesProfile;
    wind: WindConfig;
    batteryUsed: number;
    drain: boolean;
    spawn: { x: number; y: number; z: number; heading: number };
  }): void {
    const key = QUAD_PRESETS[o.quad] ? o.quad : 'freestyle5';
    const params: QuadParams = QUAD_PRESETS[key]!;
    this.quadKey = key;
    this.quad = new Quad(params, {
      rates: o.rates,
      mode: o.mode,
      acroTrainerLimit: o.mode === 'acro' ? o.trainer : 0,
      throttleLimit: this.settings.throttleLimit / 100,
    });
    if (key !== this.viewQuadKey) {
      this.viewQuadKey = key;
      this.view.setQuad(params);
    }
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
    this.viewMode = 'fpv';
    this.view.setMode('fpv');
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
    this.history.reset(q.pos, q.quat);
    this.input.zeroKeyboardThrottle();
    this.wasCrashed = false;
    this.switchSeen = false;
  }

  private startLesson(l: LessonDef): void {
    const s = l.setup;
    this.lesson = l;
    this.world.clearColliders();
    addSceneryColliders(this.world, this.scenery);
    const session = new Session(l, this.world, { ghost: this.progress.loadGhost(l.id) });
    addLayoutColliders(this.world, session.layout);
    this.session = session;
    this.lessonRates = s.rates !== undefined;
    this.view.setLayout(session.layout, s.guides === true);
    this.configureFlight({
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
    this.lesson = null;
    this.session = null;
    this.lessonRates = false;
    this.world.clearColliders();
    addSceneryColliders(this.world, this.scenery);
    this.view.setLayout(null, false);
    const y = this.world.heightAt(FREE_SPAWN.x, FREE_SPAWN.z) + SPAWN_HEIGHT;
    this.configureFlight({
      quad: st.quad,
      mode: st.freeMode,
      trainer: st.freeTrainerLimit,
      rates: st.rates,
      wind: st.freeWind > 0 ? { speed: st.freeWind, heading: 0.6, gust: st.freeWind > 2.8 ? 0.45 : 0.15 } : CALM,
      batteryUsed: 0,
      drain: st.freeBattery,
      spawn: { ...FREE_SPAWN, y },
    });
    this.view.setPilotPosition(this.pilot.x, this.pilot.y, this.pilot.z);
  }

  private endFlight(): void {
    if (!this.flightActive) return;
    this.flightActive = false;
    this.session = null;
    this.finishAt = -1;
    this.audio.silence();
    this.view.setLayout(null, false);
    this.view.setMode('chase');
    this.world.windConfig = CALM;
  }

  // ------------------------------------------------------------------ frame loop

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    const dt = Math.max(0.0005, Math.min(0.1, (now - this.last) / 1000));
    this.last = now;
    this.clock += dt;
    this.fps += (1 / dt - this.fps) * 0.06;

    const inp = this.input.poll(dt);
    this.handleKeys();

    if (this.state === 'flying') this.fly(dt, inp);
    if (this.setupScreen) this.setupScreen.update(dt);
    if (this.state === 'menu' || this.state === 'briefing') this.watchController();

    if (this.flightActive) this.drawFlight(dt, inp);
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
      case 'briefing':
      case 'free':
      case 'checklist':
      case 'debrief':
        if (esc) this.showMenu();
        break;
      case 'settings':
      case 'setup':
        if (esc) this.closeOverlay();
        break;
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
    this.say(this.viewMode === 'fpv' ? 'FPV camera' : this.viewMode === 'chase' ? 'Chase camera' : 'Line of sight: you are standing behind the pad', 'info', 2);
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
    const sticks = this.debugSticks ?? inp.sticks;
    quad.fc.setInputRate(Math.max(20, Math.min(360, this.fps)));

    if (inp.reset && this.finishAt < 0) {
      if (this.lesson) this.startLesson(this.lesson);
      else this.startFree();
      return;
    }
    this.handleArming(inp);

    const n = this.stepper.advance(dt);
    for (let i = 0; i < n; i++) {
      quad.step(TICK, sticks, this.world);
      if (session) session.step(TICK, quad, sticks);
      this.history.push(quad.pos, quad.quat);
    }
    if (quad.armed) this.flightTime += dt;
    this.fade = Math.min(1, this.fade + dt * 2.5);

    // ----- crashes
    if (quad.crashed && !this.wasCrashed) {
      this.crashAt = this.clock;
      this.audio.thud(Math.min(1, 0.35 + quad.maxImpact / 12));
    }
    this.wasCrashed = quad.crashed;
    if (quad.crashed && session && session.awaitingRespawn && this.clock - this.crashAt > 1.6) {
      const p = session.respawnPose();
      const used = quad.battery.usedMah;
      this.placeQuad(p.x, p.y, p.z, p.heading, used);
      session.notifyRespawn();
      this.fade = 0;
    }

    // ----- end of a lesson run
    if (session && session.result && this.finishAt < 0) {
      const r = session.result;
      this.progress.record(r);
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
    if (result) {
      hf.status = result.completed ? 'RUN COMPLETE' : (result.failReason ?? 'RUN ENDED').toUpperCase();
      hf.statusKind = result.completed ? 'info' : 'warn';
    } else if (quad.crashed) {
      const why = quad.crashReason === 'battery' ? 'BATTERY EMPTY' : 'CRASHED';
      hf.status = this.session?.awaitingRespawn ? why : `${why}\n${inp.source === 'keyboard' ? 'R' : 'RESET'} TO GO AGAIN`;
      hf.statusKind = 'bad';
    } else if (this.clock < this.refusalUntil) {
      hf.status = `CANNOT ARM\n${this.refusal}`;
      hf.statusKind = 'warn';
    } else if (!quad.armed) {
      if (inp.armSwitch === true) hf.status = 'ARM SWITCH IS ON\nSWITCH IT OFF FIRST';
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

  private marker(i: 0 | 1, target: Vec3 | null): void {
    if (!target) {
      this.hud.setMarker(i, false);
      return;
    }
    const p = this.proj;
    this.view.project(target.x, target.y, target.z, p);
    const w = window.innerWidth;
    const h = window.innerHeight;
    const m = 34;
    let on = p.visible && p.x >= m && p.x <= w - m && p.y >= m && p.y <= h - m;
    let x = p.x;
    let y = p.y;
    // The look-ahead marker is only a hint: off screen it would just be clutter.
    if (!on && i === 1) {
      this.hud.setMarker(1, false);
      return;
    }
    if (!on) {
      // Pin it to the edge of the view, in the direction the pilot must turn.
      const dx = x - w / 2;
      const dy = y - h / 2;
      const k = Math.min((w / 2 - m) / Math.max(1e-6, Math.abs(dx)), (h / 2 - m) / Math.max(1e-6, Math.abs(dy)));
      x = w / 2 + dx * k;
      y = h / 2 + dy * k;
      on = false;
    }
    const q = this.quad.pos;
    const d = Math.hypot(target.x - q.x, target.y - q.y, target.z - q.z);
    this.hud.setMarker(i, true, x, y, on, i === 0 ? `${d < 10 ? d.toFixed(1) : Math.round(d)} m` : '');
  }

  private drawFlight(dt: number, inp: InputFrame): void {
    const quad = this.quad;
    const session = this.session;
    const fs = this.fs;
    const flying = this.state === 'flying';
    const fpv = this.viewMode === 'fpv';

    // The newest tick is up to one tick ahead of "now"; a video delay looks further back still.
    const delayTicks = fpv ? Math.min(60, Math.max(0, this.settings.linkDelay)) : 0;
    this.history.sample(1 - this.stepper.alpha + delayTicks, fs.pos, fs.quat);

    // Video link quality: the lesson's own setting, plus range and terrain between pilot and quad.
    this.occlusionCheck -= dt;
    let blocked = this.occlusion > 0.5;
    if (this.occlusionCheck <= 0) {
      this.occlusionCheck = 0.15;
      blocked = this.terrainBlocksLink();
    }
    this.occlusion += ((blocked ? 1 : 0) - this.occlusion) * (1 - Math.exp(-dt * 5));
    const range = Math.max(0, Math.min(1, (quad.pos.distanceTo(this.pilot) - 320) / 480));
    const base = this.lesson?.setup.linkNoise ?? 0;
    fs.linkNoise = Math.min(1, base * (0.8 + 0.2 * Math.sin(this.clock * 1.7)) + range * 0.8 + this.occlusion * 0.45);

    fs.propAngle = quad.propAngle;
    fs.motorOmega = quad.motorOmega;
    fs.armed = quad.armed;
    fs.time = this.clock;
    fs.dt = dt;
    fs.fade = flying ? this.fade : 1;
    fs.course = session ? session.hud : null;
    fs.wind = this.world.windConfig;
    fs.ghost = session && session.ghostPose(this.ghostPos, this.ghostQuat) ? this.ghost : null;
    this.view.render(fs);

    if (!flying) return;

    // ----- HUD
    const hf = this.hf;
    hf.fpv = fpv;
    this.statusLine(inp);
    hf.volts = quad.battery.displayVoltage;
    hf.cellVolts = quad.battery.cellVoltage;
    hf.mah = quad.battery.usedMah - this.batteryUsedAtStart;
    hf.timer = this.flightTime;
    hf.throttle = quad.armed ? quad.fc.throttleCurve(inp.sticks.throttle) : 0;
    hf.altitude = Math.max(0, quad.agl);
    hf.speed = Math.hypot(quad.vel.x, quad.vel.z);
    const cfg = quad.fc.config;
    hf.modeText = cfg.mode === 'acro' ? (cfg.acroTrainerLimit > 0 ? `ACRO  LIMIT ${cfg.acroTrainerLimit}` : 'ACRO') : cfg.mode.toUpperCase();
    hf.showSticks = this.settings.showSticks;
    hf.fps = this.fps;
    hf.lowFps = this.lowFpsTime > 3;
    hf.task = session ? session.hud : null;
    const sm = session?.hud.message ?? null;
    if (this.toast && this.clock > this.toastUntil) this.toast = null;
    hf.toast = sm ? sm : this.toast;
    this.hud.update(hf);

    const guides = this.lesson?.setup.guides === true;
    this.marker(0, guides && session ? session.hud.target : null);
    this.marker(1, guides && session ? session.hud.nextTarget : null);

    const hintKey = `${inp.source}|${inp.armSwitch !== null}`;
    if (hintKey !== this.lastHintKey) {
      this.lastHintKey = hintKey;
      if (inp.source === 'keyboard') {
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
    const a = t * 0.11;
    const r = 46;
    const x = -6 + r * Math.cos(a);
    const z = -18 + r * Math.sin(a);
    fs.pos.set(x, this.world.heightAt(x, z) + 9 + 1.5 * Math.sin(t * 0.3), z);
    // Heading along the direction of travel, banked into the turn.
    this.euler.set(-0.1, Math.PI - a, -0.22, 'YXZ');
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

  debugArm(on: boolean): string | null {
    if (!on) {
      this.quad.disarm();
      return null;
    }
    return this.quad.arm(this.debugSticks ?? this.input.frame.sticks);
  }

  get debugQuad(): { agl: number; vy: number; onGround: boolean; armed: boolean; x: number; z: number } {
    const q = this.quad;
    return { agl: q.agl, vy: q.vel.y, onGround: q.onGround, armed: q.armed, x: q.pos.x, z: q.pos.z };
  }

  get debugResult(): unknown {
    return this.session ? this.session.result : null;
  }

  /** Start a lesson or free flight directly (used by the browser smoke test). */
  debugStart(lessonId: string | null): void {
    const l = lessonId ? lessonById(lessonId) : undefined;
    if (l) this.startLesson(l);
    else this.startFree();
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
