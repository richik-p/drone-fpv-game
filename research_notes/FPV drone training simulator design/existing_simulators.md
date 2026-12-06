# Existing FPV Drone Simulators: Competitive Landscape (state of the market, December 2026)

> **Reliability note for the report writer.** In this session, page fetching was blocked (oscarliang.com, blog.uavmodel.com and blog.unmanned.tech did not resolve; the Steam store API and the GitHub API were refused), and the shared web-search budget ran out before the final batch of queries. Every finding below therefore comes from **search-result summaries and snippets, not from full-page reads**. Where a search summary quoted a claim without pinning it to one of several co-returned pages, the citation is marked "(attribution approximate)". Steam review counts differ between snapshots (partly because Steam shows language-filtered counts by default), so ranges are given. Many 2026 "best simulator" blog posts are affiliate or SEO content and disagree with each other on prices and engines; they are used here for sentiment, not as primary facts. No Reddit, IntoFPV or YouTube threads surfaced directly in the results. Nothing in these notes came from stored memory.

## 1. What does each consumer simulator offer (developer, engine, platforms, price, physics, input, training, multiplayer, content, graphics, praise and complaints)?

### Takeaway
The paid PC market is four products (Liftoff, VelociDrone, Uncrashed, TRYP) plus a free entry point (FPV.SkyDive) and a legacy title whose online backend died in December 2025 (DRL Simulator). 2025-2026 added combat-themed sims (FPV Kamikaze Drone, Ukrainian Fight Drone Simulator), small newcomers (FPV Labs, FPVSIM, FeelFPV) and one browser-based, curriculum-first competitor (FlightDivision).

### Cited Findings

**Liftoff: FPV Drone Racing (LuGus Studios)**
- Steam lists release date 13 Sep 2018, with LuGus Studios as developer and publisher; base price $19.99 — [Steam](https://store.steampowered.com/app/410340/Liftoff_FPV_Drone_Racing/)
- Steam rating is "Overwhelmingly Positive": one snapshot shows 95% of 7,308 reviews positive; aggregator data shows roughly 14K reviews across all languages — [Steam](https://store.steampowered.com/app/410340/Liftoff_FPV_Drone_Racing/); [Steambase](https://steambase.io/games/liftoff-fpv-drone-racing/info)
- Historical low price on Steam is $11.99 — [gg.deals](https://gg.deals/game/liftoff/)
- Liftoff has "a working virtual flight controller" tuned in a Flight Controller Settings window reachable from the Workbench or the pause menu — [Liftoff support](https://www.liftoff-game.com/support)
- The Flight Controller Settings sections are Rates, PID Controller, Level Mode and Throttle; a fan guide calls PID tuning "complex, difficult, and time-consuming" and recommends the automatic "A.I. Tune" — [note.com fan guide](https://note.com/drosta_jp/n/nde092da4a676?hl=en)
- The flight controller has been LuGus's own since Physics 5.0 (2022), when it replaced an earlier Betaflight-derived one — [FPV School](https://fpvschool.com/simulators/liftoff-fpv-simulator)
- Physics 6.0 was announced 7 Nov 2025 with a full drag rework, refined propeller aerodynamics and realistic motor power limits, intended to make drones "more grounded and less floaty"; each change was tested on an experimental branch first — [Liftoff news](https://www.liftoff-game.com/news/liftoff-physics-60-announcement)
- Physics 6.0 shipped in February 2026 (milestone 1.7.0) with dynamic wind, real-world hardware limits and "true-to-life lens effects" — [FPV School](https://fpvschool.com/simulators/liftoff-fpv-simulator); [Liftoff news index](https://www.liftoff-game.com/news); [Baidu wiki](https://baike.baidu.com/en/item/Liftoff/3181159)
- A propwash toggle (customisable in options) and a new ground-effect model were added in the 1.4.x releases around 2022 — [Steam announcements](https://store.steampowered.com/news/posts/?feed=steam_community_announcements&appids=410340&enddate=1647531830); [Steam thread "disable Propwash?"](https://steamcommunity.com/app/410340/discussions/0/2577696996218735136/)
- Oscar Liang calls Liftoff "an exceptionally mature FPV sim" with "an impressive amount of content", but describes its menus and graphics as dated — [Oscar Liang](https://oscarliang.com/fpv-simulator/)
- Training content includes lessons from Joshua Bardwell, plus Angle (fully assisted) and Horizon (self-level) modes — [First Quadcopter review](https://www.firstquadcopter.com/reviews/liftoff-review/)
- A 2026 guide lists Liftoff and VelociDrone as the choices with official macOS support for Apple-silicon Macs — [flymod.net (attribution approximate)](https://flymod.net/en/txt/fpv-simulators)

**Liftoff: Micro Drones (LuGus Studios)**
- Steam shows "Very Positive" (1,243 reviews on the English page), list price $15.99, and "recommended to be played with an RC transmitter" — [Steam](https://store.steampowered.com/app/1432320/Liftoff_Micro_Drones/)
- A review aggregator lists fun flying and map design as strengths, but drone physics as the common complaint: "overly floaty, drifty", not matching real tiny whoops; reviewers suggest VelociDrone, Tiny Whoop GO or Uncrashed for micro practice — [Vaporlens review summary](https://vaporlens.app/app/1432320/liftoff_micro_drones)
- It runs natively on Linux and works on Steam Deck with an external FPV controller — [Vaporlens review summary (attribution approximate)](https://vaporlens.app/app/1432320/liftoff_micro_drones)

**VelociDrone (Bat Cave Games)**
- Released in 2016; Oscar Liang presents it as "the most authentic flying experience" — [Oscar Liang](https://oscarliang.com/fpv-simulator/)
- Sold from the developer's own shop: base licence £16.99; Micro Class Quads pack £4.00; all premium content requires the full licence — [VelociDrone shop](https://www.velocidrone.com/shop)
- Mobile apps are a separate purchase (App Store USD 7.99; Android $9.99) and a much smaller product — [App Store](https://apps.apple.com/us/app/velocidrone/id1612444734); [AppBrain](https://www.appbrain.com/app/velocidrone/com.velocidrone.velocidrone); [FPV School](https://fpvschool.com/simulators/velocidrone)
- Game modes are online multiplayer, single player and offline multiplayer — [VelociDrone](https://www.velocidrone.com/)
- "Nemesis" is offline multiplayer against other players' recorded ghost quads; it auto-matches similarly skilled pilots or loads any pilot's run from the leaderboard — [VelociDrone manual](https://www.velocidrone.com/desktop_manual)
- The site cites "well over fifty thousand recorded flights"; the track editor has over 2,000 objects — [VelociDrone features](https://www.velocidrone.com/features)
- Base licence includes 30+ racing drones and 1,000+ tracks; the community database holds 40,000+ tracks — [droni.lv retailer listing](https://droni.lv/en/product/velocidrone-fpv-simulators-base-license-eng/)
- There is "no built-in teaching sequence"; practice order is left to the user — [FlightDivision blog (a competitor's own comparison)](https://www.flightdivision.com/blog/flightdivision-vs-velocidrone)
- Minimum spec is modest: 1.7 GHz CPU, Intel HD 530 graphics, 4 GB RAM — [Unmanned Tech](https://blog.unmanned.tech/the-best-fpv-simulator-to-practice-flying/)
- Graphics are described as "noticeably dated" next to Liftoff, Uncrashed and TRYP — [UAVModel showdown (attribution approximate)](https://blog.uavmodel.com/fpv-drone-simulator-showdown-2026-liftoff-vs-velocidrone-vs-tryp-vs-uncrashed/)

**Uncrashed: FPV Drone Simulator (Luminite / Louis Rochette)**
- US list price $14.99; most sources list Luminite as developer and publisher, while Steambase names Louis Rochette — [Steam](https://store.steampowered.com/app/1682970/Uncrashed__FPV_Drone_Simulator/); [Steambase](https://steambase.io/games/uncrashed-fpv-drone-simulator)
- Review counts range from 2,558 (94% positive, one Steam snapshot) to 8,439 (95% positive, aggregator); rating is Very Positive to Overwhelmingly Positive — [Steam](https://store.steampowered.com/app/1682970/Uncrashed__FPV_Drone_Simulator/); [Steambase reviews](https://steambase.io/games/uncrashed-fpv-drone-simulator/reviews)
- A Steam sales tracker dates the title to 2021 — [markan.games](https://markan.games/games/1682970-uncrashed-fpv-drone-simulator/)
- "Physics 3.0" released 21 Oct 2026: rebuilt flight physics, tiny whoops (four BetaFPV drones), an Office map, three whoop races, PID tuning, Turtle Mode, improved analog and digital video simulation, and DLAA — [DroneCamps](https://dronecamps.com/news/uncrashed-fpv-simulator-physics-3-tiny-whoops); [Steam announcement](https://steamcommunity.com/games/1682970/announcements/detail/701029860219292393)
- Community content is distributed through Steam Workshop — [Steam Workshop](https://steamcommunity.com/app/1682970/workshop/)
- Third-party guides praise the visuals and say it needs a decent GPU; they describe the engine as Unreal Engine 5, which no primary source in the results confirms — [UAVModel muscle-memory guide (attribution approximate)](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-building-real-world-muscle-memory-2026-guide/)

**TRYP FPV: Drone Racer Simulator**
- Early Access since 30 June 2022; Steam tags include "Open World", "Realistic 6DOF" and "Multiplayer" — [Steam](https://store.steampowered.com/app/1881200/TRYP_FPV_Drone_Racer_Simulator/)
- Listed at $16.99, still Early Access, with an open beta for "its largest update"; the developer had said it would stay in Early Access through 2025 — [Steam community hub](https://steamcommunity.com/app/1881200)
- Review snapshots show 1,281 to about 2,127 reviews, both at 85% positive ("Very Positive") — [Steam](https://store.steampowered.com/app/1881200/TRYP_FPV_Drone_Racer_Simulator/)
- Positioned for cinematic flight and moving-subject (chase) practice — [FPV Wiki](https://fpvdrone.wiki/simulators/tryp-fpv/)
- Large maps (mountain ranges, coastal highways, city skylines) aimed at long-range flying; guides recommend 16 GB+ RAM and describe Unreal Engine 5 visuals — [UAVModel showdown (attribution approximate)](https://blog.uavmodel.com/fpv-drone-simulator-showdown-2026-liftoff-vs-velocidrone-vs-tryp-vs-uncrashed/)

**DRL Simulator (Drone Racing League) — online services discontinued**
- Priced around $9.99; about 4,518 Steam reviews, "Mostly Positive" at roughly 79% — [wasdland](https://www.wasdland.com/game/the-drone-racing-league-simulator-641780/); [Steambase](https://steambase.io/games/the-drone-racing-league-simulator/reviews)
- Reviewers say it ships the most built-in guidance: "54 training missions across 25 maps" (single-source count), walking the pilot from hovering to racing gates — [DroneGearHQ (attribution approximate)](https://dronegearhq.com/best/best-drone-simulator/); [Dronesgator](https://dronesgator.com/best-drone-flight-simulators)
- Official servers have been offline since about December 2025; the backend was decommissioned and the game requires authentication it can no longer obtain — [DRL-Simulator-Community](https://github.com/Georgeandrew7/DRL-Simulator-Community); [Community server project](https://github.com/Mr-milky-way/Drone-Racing-League-Community-Server)
- The league was liquidated and its assets (including Racer4 drones) auctioned in 2026 — [Wikipedia](https://en.wikipedia.org/wiki/Drone_Racing_League)
- A Steam reviewer notes the game needed the server "for most of its functionality, even saving your own race times and drone settings"; sources disagree on whether offline training still works — [Steam reviews](https://steamcommunity.com/app/641780/reviews/?p=1&browsefilter=trendyear); [Steam thread](https://steamcommunity.com/app/641780/discussions/0/562535555862381707/)

**FPV.SkyDive (Orqa)**
- Free-to-play on Steam for Windows, macOS and Linux; tagged for education — [Steam](https://store.steampowered.com/app/1278060/FPV_SkyDive__FPV_Drone_Simulator/)
- Review snapshots: 1,941 (84% positive), 2,697 (83.4%), about 3.1K (83.2%); Steam Deck playable; 4 DLC — [Steam](https://store.steampowered.com/app/1278060/FPV_SkyDive__FPV_Drone_Simulator/); [SteamDB](https://steamdb.info/app/1278060/charts/); [SteamPeaks](https://steampeaks.com/app/1278060/fpv-skydive/reviews)
- All-time peak of 1,864 concurrent players was reached on 21 Oct 2026 — [SteamDB](https://steamdb.info/app/1278060/charts/)
- Oscar Liang lists it as a free smartphone option with freestyle and racing and "good physics and graphics"; an experienced pilot's Steam review says "the sim part of this simulator feels off" — [Oscar Liang](https://oscarliang.com/fpv-simulator/); [SteamPeaks reviews](https://steampeaks.com/app/1278060/fpv-skydive/reviews)

**DCL - The Game (Climax Studios / Drone Champions AG; THQ Nordic)**
- Developers are Climax Studios and Drone Champions AG; publishers are Drone Champions League and THQ Nordic; requires Steam DRM — [PCGamingWiki](https://www.pcgamingwiki.com/wiki/DCL_-_The_Game)
- Still listed at $29.99 for Windows and macOS; one snapshot showed 34 concurrent players; no evidence of delisting was found — [Steambase](https://steambase.io/packages/dcl-the-game); [SteamPeaks](https://steampeaks.com/app/964570/dcl-the-game)

**FPV Freerider Recharged**
- $9.99 minimum on itch.io for Windows, macOS and Linux (experimental), with a free demo; supports several transmitter modes and adjustable input rates, camera and physics — [itch.io](https://fpv-freerider.itch.io/fpv-freerider-recharged)
- Also sold on Steam — [Steam](https://store.steampowered.com/app/813530)

**FPV Kamikaze Drone (HFM Games) and similar combat-themed games**
- Released 15 Dec 2023 by HFM Games; "Very Positive" with 2,398 English reviews and 12,256 in total — [Steam](https://store.steampowered.com/app/2707940/FPV_Kamikaze_Drone); [Discord game listing](https://discord.com/game/fpv-kamikaze-drone-1193856647139950622)
- Clones and follow-ups exist, e.g. "Kamikaze Strike: FPV Drone" at $5.99 — [Steam](https://store.steampowered.com/app/3902740/)

**Small 2023-2026 entrants**
- FPV Labs - Drone Simulator: Early Access from 27 May 2026 by a two-person team of FPV pilots; pitches a real PID system, propwash and turbulence, realistic crash behaviour and "the most detailed drone configurator"; mixed reviews (64-72% positive of roughly 95-108) — [Steam](https://store.steampowered.com/app/4038160/FPV_Labs_Drone_Simulator/); [Raijin](https://raijin.gg/app/4038160/FPV_Labs_Drone_Simulator)
- FPVSIM Drone Simulator: released 2023, $8.99, on Steam and Epic; rated Negative (16% of 12 reviews), with complaints about controller setup, floaty physics and inaccurate collisions — [Steam](https://store.steampowered.com/app/2605530/FPVSIM_Drone_Simulator/); [Epic Games Store](https://store.epicgames.com/en-US/p/fpvsim-2a20cb)
- FeelFPV: free with in-app map purchases (e.g. £0.99); iPhone/iPad (iOS 12+) and Apple-silicon Mac; supports gamepad, FPV radio and touch; v1.0.3 reworked physics and added propwash; one reviewer found it "way too floaty". No Windows listing was found — [App Store](https://apps.apple.com/us/app/id6474666661)
- FlightDivision: free browser sim with an ordered curriculum (see sections 4 and 6) — [FlightDivision](https://flightdivision.com/)
- Other small titles surfaced: Kistler Studios "FPV Simulator" (Windows, flight school and skill presets), "Acro Mode" (Quest VR), QuadcopterFx (iPad), Whirlwind FPV, Wireframe Drone Simulator — [Kistler](https://kistlerstudios.itch.io/fpv-simulator); [Acro Mode](https://bboth.itch.io/acro-mode); [QuadcopterFx](https://apps.apple.com/us/app/id884782635); [Whirlwind](https://restless-gamedev.itch.io/whirlwind-fpv-flight-simulator); [Wireframe](https://nateharmsfpv.itch.io/wireframe)

### Inferences
- The market splits by purpose rather than by quality tier: VelociDrone for racing, Liftoff as the all-rounder, Uncrashed and TRYP for freestyle and cinematic visuals. A training-first product does not have to beat any of them at their own speciality.
- The DRL shutdown shows that the sim with the most built-in teaching content is now effectively unavailable, which leaves the structured-tutorial slot open.
- Combat-themed FPV games now out-review several "serious" sims by count (FPV Kamikaze Drone at about 12K), which suggests demand for mission-style goals rather than open free flight.

### Gaps
- Engines were not confirmed from primary sources for VelociDrone, Uncrashed, TRYP, DRL Simulator, FPV.SkyDive, FPV Kamikaze Drone or DCL (see section 2).
- Platform lists for Uncrashed and TRYP (believed Windows-only) and release years for Liftoff: Micro Drones, DRL Simulator, FPV.SkyDive and DCL were not captured.
- TRYP's developer name, FPV Kamikaze Drone's and FPV Labs's current prices, and FPV Freerider's last update date were not found.
- Input-device support was not documented per sim beyond general statements; the Oscar Liang radio guidance could not be read in full.

## 2. Which engine does each sim use, and what is publicly known about its flight model?

### Takeaway
Engine choice is rarely stated by developers; only Liftoff's Unity base is confirmed from a primary source here. Flight-model disclosure is best for VelociDrone (full battery-to-airframe chain) and Uncrashed (user-exposed gravity, drag and prop efficiency), while Liftoff explicitly declines to simulate detailed aerodynamics.

### Cited Findings
- Liftoff runs on Unity: the Physics 5.0 announcement says its new controller was built to replace reliance on "Unity's physics updates", and that the team updated the engine to a more recent version — [Liftoff news](https://www.liftoff-game.com/news/physics-50-ready-testing)
- LuGus "do not simulate a detailed aerodynamics model, as too computationally expensive" — [FPV School](https://fpvschool.com/simulators/liftoff-fpv-simulator); see also [Liftoff simulations page](https://www.liftoff-game.com/liftoff-simulations)
- VelociDrone's physics is "a chain simulated end to end, from the battery through the ESC and flight controller to the motors, propellers and airframe drag" — [FPV School](https://fpvschool.com/simulators/velocidrone)
- VelociDrone has no parts-level builder: each of roughly 100 prebuilt models carries fifteen settings (drag, propeller size, power and profile, weight, camera, battery simulation); motor kV is simulated but not exposed; the Betaflight dialog stops short of gyro and notch filters; the physics update rate is a user setting whose value is not published — [FPV School](https://fpvschool.com/simulators/velocidrone)
- VelociDrone offers a Betaflight 4.2 port as an alternative to Bat Cave Games' own flight controller — [FPV Simulators directory](https://fpvsimulators.com/simulators/velocidrone)
- A 2026 UAVModel guide instead says VelociDrone lets you set weight and motor kV under Settings → Drone Setup → Custom — [UAVModel](https://blog.uavmodel.com/fpv-simulator-training-velocidrone-to-real-flight-transition-and-skill-drills-2026-guide/); contradicted by [FPV School](https://fpvschool.com/simulators/velocidrone)
- Uncrashed "exposes its physics instead of hiding it": pilots set gravity, air friction and propeller efficiency directly, with efficiency tied to throttle level; two flight-model generations ship side by side — [FPV School](https://fpvschool.com/simulators/uncrashed-fpv)
- Uncrashed's store page lists updated thrust and propwash simulation, improved collision stability and PID tuning, with throttle mid, expo and hover point matched to the latest Betaflight and drone settings "based on real values" — [Steam](https://store.steampowered.com/app/1682970/Uncrashed_FPV_Drone_Simulator/)
- TRYP's developers introduced "simplified physics factors" so players can tweak handling, and said default PID builds need tweaking because the model does not account for prop guards — [Steam discussions (older developer post; exact thread attribution approximate)](https://steamcommunity.com/app/1881200/discussions/0/686366529729704857/)
- FPVSIM claims quadrotor dynamics with motor, propeller, throttle, PID and rate behaviour; FPV Labs claims a real PID system, propwash and turbulence — [Steam FPVSIM](https://store.steampowered.com/app/2605530/FPVSIM_Drone_Simulator/); [Steam FPV Labs](https://store.steampowered.com/app/4038160/FPV_Labs_Drone_Simulator/)
- The professional MVRsimulation FPV trainer uses a flight model from Bihrle Applied Research on its VRSG scene generator — [MVRsimulation](https://www.mvrsimulation.com/products/fpv-uav-simulator.html)
- Several hobby sims run real Betaflight firmware in the loop (SITL in lockstep, or compiled to WebAssembly) instead of re-implementing the flight controller — [cmpsmn/fpv-sim](https://github.com/cmpsmn/fpv-sim); [panpi-loska/browser-fpv-simulator](https://github.com/panpi-loska/browser-fpv-simulator)

### Inferences
- Every major sim has had at least one full physics rewrite (Liftoff 5.0 in 2022 and 6.0 in 2026; Uncrashed 3.0 in October 2026; TRYP overhauls), which indicates that the flight model is the main axis of competition and that none is considered finished.
- The trend is away from engine-supplied rigid-body physics toward custom integrators and custom or real flight-controller code. A new sim should own its physics step and controller loop.
- Publishing physics parameters and update rates would itself be a differentiator, because no commercial sim documents them.

### Gaps
- No primary source confirmed that VelociDrone, DRL Simulator or FPV.SkyDive use Unity, or that Uncrashed and TRYP use Unreal Engine (4 or 5). Third-party blogs call both Uncrashed and TRYP "Unreal Engine 5"; one such claim also mentions "destructible environments" and reads like filler. Treat engine attributions other than Liftoff's as unverified.
- "VelociDrone's physics tuning with real pilots" could not be sourced.
- Physics tick rates, motor and prop models, and battery-sag models are not published for any commercial sim found.

## 3. Which sims are regarded as most physically accurate, and what do pilots say is wrong in each?

### Takeaway
VelociDrone is the consensus pick for accuracy and real-world transfer, with Liftoff second after its February 2026 Physics 6.0. "Floaty" is the complaint made against nearly every other sim. These rankings are reviewer opinion; no independent measurement was found.

### Cited Findings
- VelociDrone is called "widely considered the most realistic FPV sim available"; one review says "Gravity feels right, propwash is modeled realistically" — [UAVModel transfer guide](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-which-actually-translates-to-real-flying-2026-guide/); [FPV Drone Guide (attribution approximate)](https://fpvdroneguide.com/blog/best-fpv-simulators-2026)
- GetFPV frames the same question in its title, "Velocidrone: The Most Realistic FPV Simulator?" — [GetFPV Learn](https://www.getfpv.com/learn/fpv-flight-academy/velocidrone-the-most-realistic-fpv-simulator/)
- VelociDrone's weakness is its racing focus: its freestyle physics are described as less polished than Liftoff's — [FPV Drone Guide (attribution approximate)](https://fpvdroneguide.com/blog/best-fpv-simulators-2026)
- Liftoff's Physics 6.0 "narrowed the gap but VelociDrone still holds the edge"; Liftoff's default quads feel slightly "floatier", though adjustable — [UAVModel transfer guide](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-which-actually-translates-to-real-flying-2026-guide/)
- LuGus itself framed the Physics 6.0 drag rework as making drones "less floaty" — [Liftoff news](https://www.liftoff-game.com/news/liftoff-physics-60-announcement)
- Liftoff: Micro Drones is criticised as "overly floaty, drifty" and unlike real tiny whoops — [Vaporlens](https://vaporlens.app/app/1432320/liftoff_micro_drones)
- Uncrashed is rated weakest of the big three for transfer ("muscle memory doesn't transfer as cleanly"); guides suggest using it for the first few hours and then moving on — [UAVModel transfer guide](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-which-actually-translates-to-real-flying-2026-guide/)
- Other reviewers place Uncrashed between Liftoff and TRYP, or call it the "heaviest, most grounded flight model" that suits cinematic lines but frustrates racers — [UAVModel comparison](https://blog.uavmodel.com/fpv-simulator-comparison-2026-liftoff-velocidrone-tryp-uncrashed-and-drl/); [UAVModel muscle-memory guide](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-building-real-world-muscle-memory-2026-guide/)
- Uncrashed players reported the drone feeling floaty after an update and unexpected throttle behaviour after crashes; a 2021 thread asked how to stop it feeling like "a heat-seeking missile", with replies suggesting heavier gravity and drone weight — [Steam thread](https://steamcommunity.com/app/1682970/discussions/0/4409668685900874167); [Steam thread](https://steamcommunity.com/app/1682970/discussions/0/3117046824727781091)
- TRYP draws the harshest physics reviews: "flying a balloon", slow to react or change direction, floats sideways despite tuning, and "barely lift off the ground at half throttle"; opinion on whether updates helped is split — [Steam negative reviews](https://steamcommunity.com/app/1881200/negativereviews/?browsefilter=toprated); [Steam thread "Got worse?"](https://steamcommunity.com/app/1881200/discussions/0/597388550651018201/)
- FPV.SkyDive, FeelFPV and FPVSIM each draw "feels off" or "floaty" comments — [SteamPeaks](https://steampeaks.com/app/1278060/fpv-skydive/reviews); [App Store](https://apps.apple.com/us/app/id6474666661); [Steam](https://store.steampowered.com/app/2605530/FPVSIM_Drone_Simulator/)
- A user on the FPV Freerider page says it "feels far more realistic than Liftoff", though its maximum rate setting is limiting — [itch.io](https://fpv-freerider.itch.io/fpv-freerider-recharged)
- Guides say sims in general do not reproduce propwash fully, battery sag, damaged props, wind around buildings or radio-link latency, and estimate that a sim transfers "80-90% of skills" — [Fly Away Simulation](https://flyawaysimulation.com/ask/answers/best-free-drone-flight-simulators/); [UAVModel transfer guide](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-which-actually-translates-to-real-flying-2026-guide/)

### Inferences
- "Floaty" most plausibly bundles three modelling errors: too little drag at speed, thrust-to-weight or throttle curves that do not match a real quad, and missing motor spin-up delay. Liftoff's fix (drag rework plus motor power limits) and the Uncrashed advice (more gravity and weight) both point to drag and power limits as what pilots notice first.
- Accuracy reputation tracks racing use: VelociDrone's leaderboards force its physics to be consistent and repeatable, which may matter as much as fidelity.
- Whoop and micro physics are a recognised weak spot across the market.

### Gaps
- No controlled study or instrumented comparison of sim physics against real flight logs was found; the "80-90%" transfer figure is an unsourced blog estimate.
- Specific pilot commentary on ground effect, battery sag and throttle response per sim was thin; propwash and floatiness dominate the discussion found.
- No direct Reddit, IntoFPV or YouTuber (e.g. Joshua Bardwell) comparisons were retrieved.

## 4. What structured training features exist today, how good are they pedagogically, and does any sim give objective feedback on stick smoothness, throttle control or line quality?

### Takeaway
Structured teaching is thin: DRL had the largest mission set but is offline, Liftoff has a training programme with mixed reviews, VelociDrone has none, and the only curriculum-first product found is the browser-based FlightDivision. No consumer sim was found that scores stick smoothness, throttle control or line quality; feedback is limited to lap times, ghosts, leaderboards and replays.

### Cited Findings
- DRL Simulator: "54 training missions across 25 maps", plus time-trial ghosts and leaderboards; it has had no updates since 2023 and lost its servers in December 2025 — [DroneGearHQ (attribution approximate)](https://dronegearhq.com/best/best-drone-simulator/); [DRL-Simulator-Community](https://github.com/Georgeandrew7/DRL-Simulator-Community)
- Liftoff: a 2026 guide says its "updated training program provides an excellent structured learning path for complete beginners" — [Oscar Liang / flymod.net (attribution approximate)](https://oscarliang.com/fpv-simulator/); [flymod.net](https://flymod.net/en/txt/fpv-simulators)
- Liftoff's tutorials were criticised in a 2023 Steam thread ("Regarding the tutorials as they are now I would ignore them") over throttle behaviour; another user noted a newer version shipped a new tutorial — [Steam thread](https://steamcommunity.com/app/410340/discussions/0/3758850762509200041/?ctp=1)
- Several Liftoff users suggest pairing the sim with external YouTube drill series, such as FPV Academy's beginner drills — [Steam thread (attribution approximate)](https://steamcommunity.com/app/410340/discussions/0/3758852882968117678)
- VelociDrone offers Nemesis ghost racing and per-track leaderboards as its feedback loop, but no teaching sequence — [VelociDrone manual](https://www.velocidrone.com/desktop_manual); [FlightDivision blog](https://www.flightdivision.com/blog/flightdivision-vs-velocidrone)
- Uncrashed: no official tutorial-mission mode was found; the developer's beginner tips post advises hovering, throttle control and smooth inputs on large open maps, and creators publish daily-drill videos — [Steam news](https://store.steampowered.com/news/app/1682970/view/490458677934818917); [YouTube drill routine](https://www.youtube.com/watch?v=Iwy0DRQjp6o)
- FlightDivision's lessons run in a fixed order (Takeoff and Forward, Turns, Stopping, Stay Calm, Basic Tricks, Flow) because "each skill depends on the one before it" — [FlightDivision blog](https://www.flightdivision.com/blog/flightdivision-vs-velocidrone)
- Ukrainian Fight Drone Simulator has an "Academy" with courses (Basic pilot, Kamikaze, Bomber, Air interceptor), a "Battleground" survival mode and a "Planner" for user-built missions — [MobyGames](https://www.mobygames.com/game/251525/ukrainian-fight-drone-simulator/)
- Kistler Studios' FPV Simulator includes a flight school with beginner, intermediate and pro presets — [itch.io](https://kistlerstudios.itch.io/fpv-simulator)
- Closest thing to objective input feedback: the open-source fdfpv sim records sticks in replays, shows them on playback and exports a "Sticks CSV" (October 2026 release) — [fdfpv pull request](https://github.com/fdflabs/fdfpv/pull/971)
- A non-FPV multicopter training web tool offers an instructor panel, violation log, telemetry chart and downloadable certificate — [ProCalcLab](https://procalclab.com/online-multicopter-flight-training-simulator/)
- Military VR trainers do log performance: SKIFTECH's instructor dashboard records every exercise with statistics and after-action review — [United24 Media](https://united24media.com/war-in-ukraine/new-ukrainian-vr-simulator-recreates-russian-fpv-drone-threats-18931)
- FlightDivision's blog cites Chen et al. (2024, Frontiers in Public Health) for the claim that ordered practice outperforms the same hours of free flying — [FlightDivision blog](https://www.flightdivision.com/blog/flightdivision-vs-velocidrone)

### Inferences
- Existing "training" is mostly content (missions, gates) rather than instruction: there is no evidence of mastery gating, error diagnosis or adaptive difficulty in any consumer sim.
- Automated scoring of smoothness (e.g. stick jerk), throttle discipline (altitude variance) and line quality (deviation from a reference path) appears to be an open niche, since the data is already available inside every sim.
- Ghost racing against similar-skill pilots (Nemesis) is the best-liked feedback mechanic found and is worth adapting to drills, not only races.

### Gaps
- FlightDivision's lesson mechanics (scoring, pass criteria, feedback) could not be examined; all detail comes from its own marketing blog, and the Chen et al. citation was not verified.
- TRYP and FPV.SkyDive tutorial content was not captured.
- No instructor or coach commentary on sim pedagogy was found.

## 5. What do beginners struggle with in these sims?

### Takeaway
The three recurring obstacles are the jump to acro (rate) mode, getting a radio recognised and calibrated, and not knowing what rates and camera angle to use. Sims respond with angle/horizon modes and presets, but leave the transition itself to the learner.

### Cited Findings
- Beginners "may need over 50 hours of practice between FPV simulators and beginner drones just to learn the controls" — [TechRadar](https://www.techradar.com/reviews/betafpv-cetus-pro-kit-review)
- A Liftoff user found acro overwhelming at first and recommends lowering rates and practising in self-level or angle mode before switching — [Steam thread](https://steamcommunity.com/app/410340/discussions/0/3758852882968117678)
- A Steam beginner guide says to use stabilised mode only for the first few hours ("your goal is to move on to ACRO") and that reducing camera angle to slow the drone "is the most important thing for beginners" — [Steam guide](https://steamcommunity.com/sharedfiles/filedetails/?id=3409030324)
- Angle mode "builds different habits because the quad self-levels" — [Fly Away Simulation](https://flyawaysimulation.com/ask/answers/fpv-drone-flight-simulator-get-started/)
- Recommended first-run setup: connect the transmitter over USB, calibrate all four axes, choose Mode 2 and acro, keep default rates, set 10-20 degrees of camera tilt, and confirm throttle reaches minimum at the bottom of its travel — [Fly Away Simulation](https://flyawaysimulation.com/ask/answers/fpv-drone-flight-simulator-get-started/)
- Controller setup is a visible failure point: FPVSIM's negative reviews cite it; Kistler's sim tells users to remap throttle output to 0-100% on some radios; some sims do not detect the ExpressLRS Bluetooth joystick — [Steam](https://store.steampowered.com/app/2605530/FPVSIM_Drone_Simulator/); [itch.io](https://kistlerstudios.itch.io/fpv-simulator); [Oscar Liang](https://oscarliang.com/expresslrs-bluetooth-joystick/)
- Liftoff's tutorial itself confused users over throttle stick position — [Steam thread](https://steamcommunity.com/app/410340/discussions/0/3758850762509200041/?ctp=1)
- Guides advise matching sim rates, camera angle and transmitter to the real quad ("always use your actual FPV transmitter") — [UAVModel transfer guide](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-which-actually-translates-to-real-flying-2026-guide/)
- Liftoff's PID settings are complex enough that a fan guide tells users to rely on "A.I. Tune" — [note.com fan guide](https://note.com/drosta_jp/n/nde092da4a676?hl=en)

### Inferences
- The "acro cliff" is handled by an abrupt mode switch everywhere; a graded assist that fades self-levelling out would be new.
- A guided first-run wizard (detect radio, calibrate, check throttle range and channel order, pick sane rates and camera tilt) addresses the most common reason beginners fail before their first flight.
- Rates confusion suggests starting learners on one fixed, documented rate profile and introducing tuning later.

### Gaps
- No first-hand beginner threads from Reddit or IntoFPV were retrieved, so frequency of each problem is not quantified.
- No data was found on dropout rates or hours-to-first-real-flight by sim.

## 6. What do they charge, and how large are their user bases (Steam review counts and scores)?

### Takeaway
Paid sims cluster at $10-$20 one-time purchases with no subscriptions; free options are FPV.SkyDive, FeelFPV and FlightDivision. Liftoff is the largest by a wide margin (about 500k estimated owners), and prices in third-party guides are frequently wrong.

### Cited Findings

| Simulator | Price (list) | Steam reviews (snapshot range) | Other scale signals | Sources |
|---|---|---|---|---|
| Liftoff: FPV Drone Racing | $19.99 | 95% of 7,308 to ~14K; Overwhelmingly Positive | ~500,000 owners (estimate); peak 938 concurrent; ~40K followers | [Steam](https://store.steampowered.com/app/410340/Liftoff_FPV_Drone_Racing/); [SteamSpy](https://steamspy.com/app/410340); [Tracker Network](https://tracker.gg/population/steam/410340); [GaugeDB](https://gaugedb.com/app/410340/liftoff-fpv-drone-racing) |
| Liftoff: Micro Drones | $15.99 | 1,243 (English); Very Positive | — | [Steam](https://store.steampowered.com/app/1432320/Liftoff_Micro_Drones/) |
| VelociDrone | £16.99 base; Micro pack £4.00; mobile $7.99-$9.99 | No Steam listing surfaced | "well over fifty thousand recorded flights"; 40,000+ community tracks | [Shop](https://www.velocidrone.com/shop); [Features](https://www.velocidrone.com/features) |
| Uncrashed | $14.99 | 2,558 (94%) to 8,439 (95%) | Lowest recent price $11.24 | [Steam](https://store.steampowered.com/app/1682970/Uncrashed__FPV_Drone_Simulator/); [gg.deals](https://gg.deals/game/uncrashed-fpv-drone-simulator/) |
| TRYP FPV | $16.99 (Early Access) | 1,281 to ~2,127; 85% | — | [Steam community](https://steamcommunity.com/app/1881200) |
| DRL Simulator | ~$9.99 | ~4,518; ~79% Mostly Positive | Servers offline since Dec 2025 | [wasdland](https://www.wasdland.com/game/the-drone-racing-league-simulator-641780/) |
| FPV.SkyDive | Free (4 DLC) | 1,941 (84%) to ~3.1K (83%) | Peak 1,864 concurrent on 21 Oct 2026 | [SteamDB](https://steamdb.info/app/1278060/charts/) |
| DCL - The Game | $29.99 | Not captured | 34 concurrent at snapshot | [SteamPeaks](https://steampeaks.com/app/964570/dcl-the-game) |
| FPV Freerider Recharged | $9.99 (itch.io minimum) | Not captured | Free demo | [itch.io](https://fpv-freerider.itch.io/fpv-freerider-recharged) |
| FPV Kamikaze Drone | Not captured | 2,398 (English) / 12,256; Very Positive | Developer plans gradual price rises | [Discord listing](https://discord.com/game/fpv-kamikaze-drone-1193856647139950622) |
| Ukrainian Fight Drone Simulator | $29.99 | 79% of 932 | 71 concurrent at snapshot | [Steam](https://store.steampowered.com/app/2862860/Ukrainian_Fight_Drone_Simulator_UFDS__FPV_drone_simulator/); [SteamPeaks](https://steampeaks.com/app/2862860/ukrainian-fight-drone-simulator) |
| FPV Labs | Not captured | 64-72% of ~95-108 | Early Access, May 2026 | [Steam](https://store.steampowered.com/app/4038160/FPV_Labs_Drone_Simulator/) |
| FPVSIM | $8.99 | 16% of 12; Negative | — | [Steam](https://store.steampowered.com/app/2605530/FPVSIM_Drone_Simulator/) |
| FeelFPV | Free + in-app maps | App Store only | — | [App Store](https://apps.apple.com/us/app/id6474666661) |
| FlightDivision | Free (browser); Steam release planned | — | — | [FlightDivision](https://flightdivision.com/) |
| DJI Virtual Flight | Free; support ended 21 Mar 2024 | — | — | [DJI](https://www.dji.com/downloads/softwares/dji-virtual-flight) |

- Liftoff's live concurrent players in late November 2026 ranged from about 400 to 740 depending on tracker and time — [Steambase](https://steambase.io/games/liftoff-fpv-drone-racing/steam-charts); [Tracker Network](https://tracker.gg/population/steam/410340)
- Third-party guides list VelociDrone anywhere from $16.50 to $23, TRYP from $14.99 to $24.99, and DRL from free to $19.99 — [YohoRC](https://yohorc.com/buyers-guide/best-fpv-simulators/); [FlightDivision comparison](https://flightdivision.com/blog/best-fpv-simulator-2026-compared); [PropelRC](https://www.propelrc.com/best-drone-flight-simulators/)
- Ukrainian Fight Drone Simulator was discounted 25% to $22.49 on 2 Oct 2026 — [SteamRaw](https://steamraw.com/app/2862860/ukrainian-fight-drone-simulator)

### Inferences
- The whole dedicated-FPV-sim audience on Steam is small: the leader peaks under 1,000 concurrent players. A free, zero-install product competes on reach rather than on taking share from paid sims.
- Pricing has been stable at one-time purchases for years; DLC (Liftoff, VelociDrone, SkyDive) is the only upsell model observed.
- FPV.SkyDive hitting its all-time peak in October 2026 suggests the free tier is still growing.

### Gaps
- VelociDrone publishes no user or sales figures, and it is not on Steam, so its base cannot be compared directly.
- Exact all-language Steam review totals as of December 2026 could not be pulled (Steam API blocked).
- No revenue or owner estimates were found for sims other than Liftoff.

## 7. Are there browser-based or open-source FPV sims of quality, and what limits them?

### Takeaway
Browser FPV sims exist but are mostly hobby projects; FlightDivision is the only one positioned as a product, and a few 2025-2026 open-source projects are technically ambitious (real Betaflight in WebAssembly, WebHID radio input, Gaussian-splat worlds). Research simulators (AirSim, Flightmare, gym-pybullet-drones) target autonomy and reinforcement learning, not human stick training.

### Cited Findings

**Browser-based**
- FlightDivision: free, in-browser 5-inch freestyle quad with "Acro-mode physics with Betaflight rate curves, full radio support, and stick calibration"; no account or install; lessons and free flight to "stay free forever"; Steam release planned — [FlightDivision sim](https://flightdivision.com/sim); [FlightDivision](https://flightdivision.com/); [FlightDivision blog](https://www.flightdivision.com/blog/fastest-way-to-start-fpv-simulator-training)
- ShramkoGSFPV: MIT-licensed browser sim on WebGPU + PlayCanvas that flies through 3D Gaussian Splatting scans, with Betaflight rates and PID, swept-voxel collision, EdgeTX radio over WebHID, gamepad or touch, and pasting of a Betaflight CLI `diff`; its Gamepad API path is "not yet tested on real hardware" — [GitHub](https://github.com/AndriiShramko/ShramkoGSFPV)
- RetroFPV browser sim runs real Betaflight firmware via libfpv compiled to WebAssembly (GPL-3.0-or-later) — [GitHub](https://github.com/panpi-loska/browser-fpv-simulator)
- Sweet-Shots/fpv-drone-sim is a rate-mode sim in a single HTML file using Betaflight's rate formula (RC Rate, Super Rate, Expo) — [GitHub](https://github.com/Sweet-Shots/fpv-drone-sim)
- Nexus FPV (itch.io, beta) exports flight telemetry datasets; its only comment is from a user who could not work out how to play — [itch.io](https://webxos.itch.io/nexus-fpv)
- Older three.js projects are abandoned or minimal: quadwebgl (last pushed 2016), drone.js (in progress, FPV camera only on roadmap), KISS FPV (Gamepad API, several camera layouts) — [quadwebgl](https://www.github.com/glurp/quadwebgl); [drone.js](https://github.com/zz85/drone.js); [KISS FPV](https://awesome.ecosyste.ms/projects/github.com%2Fjosepedrodias%2Ffpv)
- A three.js forum developer added fisheye and motion blur to make an FPV sim's view more authentic; Nanawing is a free Babylon.js/WebGL2 browser sim for FPV flying wings — [three.js forum](https://discourse.threejs.org/t/fpv-drone-simulator/89651); [Babylon.js forum](https://forum.babylonjs.com/t/nanawing-a-free-no-download-browser-fpv-flying-wing-sim-babylon-js-v7-webgl2/63843)

**Open-source desktop and Betaflight-in-the-loop**
- Static Horizon FPV Sim (Godot 4) implements all four Betaflight rate types (Betaflight, Actual, Quick, KISS) from `rc.c` formulas, targets low-spec PCs, and is source-available under PolyForm Noncommercial — [GitHub](https://github.com/florian010230/static-horizon-fpv-simulator); [Static Horizon](https://statichorizonfpv.com/simulator)
- A Godot + C++ project flies real Betaflight SITL in lockstep on a physics model built from part specs; Betaflight Configurator can connect on TCP port 5761 to change rates or PIDs live — [cmpsmn/fpv-sim (attribution approximate; may be cheesejaguar/fpv-sim)](https://github.com/cmpsmn/fpv-sim)
- SimITL (GPL v3) wraps Betaflight's SITL target for use by a game engine; a paid Steam DLC, "SITL Forge", adds a Betaflight SITL bridge — [SimITL](https://gitee.com/BlueBuger/SimITL); [Steam](https://store.steampowered.com/app/4609340)
- Betaflight's own SITL is weakly supported: users on PR #12346 report outdated docs and a broken Gazebo start command, and a 2026 paper says Betaflight "offers limited SITL support" — [Betaflight PR #12346](https://github.com/betaflight/betaflight/pull/12346/); [aerial-autonomy-stack paper](https://arxiv.org/html/2602.07264v2)
- RealFlight bridges exist for ArduPilot and PX4 (and a community one for Betaflight); a PX4 bridge author reports round trips stalling about 200 ms — [ArduPilot docs](https://ardupilot.org/dev/docs/sitl-with-realflight.html); [PX4 forum](https://discuss.px4.io/t/sharing-px4-flightaxis-bridge-realflight-evolution-as-a-px4-simulator/49248); [RealFlightBridge](https://gitee.com/auto-robot/RealFlightBridge)
- Betaflight is GPL-3.0, so embedding its code imposes GPL terms; one project's notes state "formulas may be re-implemented, code may not be copied" — [ShramkoGSFPV AGENTS.md](https://github.com/AndriiShramko/ShramkoGSFPV/blob/main/AGENTS.md)

**Research simulators**
- A survey groups AirSim, Flightmare and FlightGoggles as vision-focused and Flightmare and gym-pybullet-drones as learning-focused — [Survey of Simulators for Aerial Robots](https://ris.utwente.nl/ws/portalfiles/portal/462080950/2311.02296v6.pdf)
- Microsoft archived AirSim to focus on the commercial Project AirSim; the Colosseum fork (CodexLabs) continues it on Unreal, though that repo is also shown as a public archive — [Wikipedia](https://en.wikipedia.org/wiki/AirSim); [ArduPilot docs](https://ardupilot.org/dev/docs/sitl-with-airsim.html); [Colosseum](https://github.com/CodexLabsLLC/Colosseum)
- AirSim couples physics to rendering, limiting speed; Flightmare (Unity) decouples them; gym-pybullet-drones is lightweight pure Python with low visual fidelity and coarse aerodynamics; newer GPU-based successors include MuJoCo-Drones-Gym and OmniDrones — [Parallel RL simulation paper](https://arxiv.org/pdf/2209.11094); [gym-pybullet-drones paper](https://arxiv.org/pdf/2103.02142); [MuJoCo-Drones-Gym](https://arxiv.org/pdf/2606.08039)
- Embry-Riddle's ERUPT (Uncrewed Pilot Trainer) is a university sim for fixed-wing or multirotor UAS (plus an ROV option) used for mission planning; it requires a specific joystick and is not an FPV acro trainer — [Embry-Riddle](https://erau.edu/research-and-innovation/labs/uncrewed-pilot-trainer); [ERUPT overview](https://trainme.erau.edu/erupt/overview/)

### Inferences
- Browser sims are limited less by rendering than by input and trust: radio support through the Gamepad API is the least-tested part of even the best open project, and none publishes evidence that its physics matches a real quad.
- Re-implementing Betaflight's published rate formulas (rather than embedding GPL code) is the common, licence-safe route to "your real rates work here".
- No research simulator is a usable human trainer out of the box; their value is in validated dynamics models, not in user experience.
- A browser sim that pairs a credible flight model with a real curriculum would have one direct competitor (FlightDivision), whose quality is not independently reviewed.

### Gaps
- Gamepad API and WebHID limits for RC transmitters (axis resolution, polling tied to frame rate, browser support) could not be researched; the search budget ran out.
- GitHub stars and last-commit dates could not be retrieved (API access not enabled).
- FlightGoggles, RotorPy, Agilicious and Aerial Gym were not covered by the results; "QuadSim" was not found.
- No independent review of FlightDivision's physics or lessons was found; a "Flight Division" game by "valcoh" on a games portal may or may not be the same project — [SlowDen](https://slowden.com/games/flight-division/).

## 8. What military, professional and enterprise FPV training simulators appeared in 2023-2026, and how do they train?

### Takeaway
Professional FPV trainers differ from consumer sims in three ways: they model the degraded link (jamming, video loss with range, radio horizon), they give instructors scenario editors and after-action review, and they run on low-cost COTS radios and laptops. Ukraine's UFDS also sells a consumer edition on Steam.

### Cited Findings
- Ukrainian Fight Drone Simulator (UFDS), by Simtech Solutions, launched publicly on Steam on 10 Dec 2025; advanced stages need a closed version restricted to verified Ukrainian military personnel — [Ukrainska Pravda](https://www.pravda.com.ua/eng/news/2025/12/10/8011238); [Wikipedia](https://en.wikipedia.org/wiki/Ukrainian_Fight_Drone_Simulator)
- Over 5,000 drone pilots were trained on UFDS at operator schools; the training version is provided to the military at no cost — [Ukrainska Pravda](https://www.pravda.com.ua/eng/news/2025/12/10/8011238); [Euromaidan Press](https://euromaidanpress.com/2026/08/22/ukraine-is-fielding-more-drone-hunters-than-ever-free-simulator-now-lets-operators-learn-each-one-before-it-reaches-their-hands/)
- UFDS features: Academy courses, EW interference in missions, radio-horizon effects, detailed battery modelling, real airframes (e.g. 7-10 inch FPV types), full multiplayer; flight is simulated "from device launch to its destruction, target impact, or loss of control" — [MobyGames](https://www.mobygames.com/game/251525/ukrainian-fight-drone-simulator/); [Steam](https://store.steampowered.com/app/2862860/Ukrainian_Fight_Drone_Simulator_UFDS__FPV_drone_simulator/); [Militarnyi](https://militarnyi.com/en/news/ukrainian-developers-unveil-realistic-combat-drone-simulator-ufds-on-steam/)
- A Ukrainian studio reports more than 7,000 military operators trained on a simulator "built to behave almost exactly like a real FPV strike drone", given to the armed forces free (product unnamed in the result) — [DroneXL](https://dronexl.co/2026/07/04/ukraines-combat-drone-sim-trained-7000/)
- MVRsimulation's FPV UAV Simulator (shown at I/ITSEC 2024) is an "ultra-low footprint" device: a COTS handheld controller and laptop, viewed through 2D video goggles or the controller screen, on the VRSG image generator — [MVRsimulation](https://www.mvrsimulation.com/products/fpv-uav-simulator.html); [Soldier Systems](https://soldiersystems.net/2024/12/05/mvrsimulation-introduces-first-person-view-uav-simulator-at-i-itsec-2024/)
- It degrades the video stream as range increases and mimics counter-UAV jammers; a level editor lets instructors build scenarios; it can network with other simulators — [MVRsimulation](https://www.mvrsimulation.com/products/fpv-uav-simulator.html); [NextGen Defense](https://nextgendefense.com/fpv-drone-ops-simulator/)
- MVRsimulation's FPV Team Trainer (I/ITSEC 2025) supports groups of four or more; instructors watch trainee video feeds and ATAK data live, with one instructor station linking up to five four-ship kits — [Airforce Technology](https://www.airforce-technology.com/news/mvrsimulation-fpv-team-trainer-suas/)
- MAK Technologies also markets an "FPV Drone Simulator" — [MAK](https://www.mak.com/simulation-solutions/fpv-drone-simulator)
- SKIFTECH's VR "Reflex - Minus Drone" trains troops to counter FPV drones: multiple drone types, seven manoeuvre scenarios, progressive difficulty, and an instructor dashboard with statistics and after-action review — [United24 Media](https://united24media.com/war-in-ukraine/new-ukrainian-vr-simulator-recreates-russian-fpv-drone-threats-18931)
- L7 Simulators' VR systems are used for counter-drone and interceptor-UAV training; units train on the simulator before live firing during a roughly 14-day adaptation course — [Ukrainska Pravda](https://www.pravda.com.ua/eng/news/2026/03/12/8025114); [Janes](https://www.janes.com/defence-intelligence-insights/defence-news/c4isr/eurosatory-2026-ukraines-air-command-centre-using-l7-simulator-system-for-interceptor-uav-training)
- Killhouse Academy trainees learn through "both computer simulations and practical flight" with real drones — [CBS News](https://www.cbsnews.com/news/inside-killhouse-academy-where-ukraines-fighters-learn-to-fly-drones)
- A Ukrainian training-school article recommends VelociDrone as one of the best options for schools — [VGI](https://vgi.com.ua/en/how-to-master-drone-flight-using-simulators/)

### Inferences
- The professional feature set (link degradation, battery modelling, scenario editor, instructor review) is the clearest list of what consumer sims omit, and none of it requires high-end graphics.
- Military schools use sims as a gate before live flight, which implies they need pass/fail criteria; consumer sims provide none.

### Gaps
- No "ERUPT" military FPV simulator was found; the only match is Embry-Riddle's university trainer (section 7). The name may refer to something not indexed, or to that product.
- Sim-hour requirements at FPV pilot schools, and any US or NATO use of commercial sims, could not be researched (search budget exhausted).
- No public-safety-specific FPV trainer was found.
- A page claiming skill-transfer statistics for Ukrainian sim training gives no sources and was not used — [ukraine-war-analytics](https://ukraine-war-analytics.com/drones/drone-simulator-training-effectiveness.html).

## 9. What is the status of DJI's simulators, and which Betaflight/EdgeTX-ecosystem tools do pilots use alongside sims?

### Takeaway
DJI has left the simulator space: DJI Virtual Flight has been unsupported since March 2024. The surrounding tooling is about getting a real radio into a sim (EdgeTX USB joystick, ExpressLRS Bluetooth joystick, Betaflight HID) and carrying real rates across.

### Cited Findings
- DJI Virtual Flight is labelled "Updates discontinued"; maintenance and support ended 21 March 2024, existing installs still work, and DJI points users to third-party simulators — [DJI downloads](https://www.dji.com/downloads/softwares/dji-virtual-flight); [App Store](https://apps.apple.com/us/app/id1541992396)
- EdgeTX radios offer two USB joystick modes, Classic and Advanced, and publish joystick-mapping information for game developers — [EdgeTX manual](https://manual.edgetx.org/color-radios/model-settings/model-setup/usb-joystick); [EdgeTX developer note](https://manual.edgetx.org/edgetx-how-to/joystick-mapping-information-for-game-developers)
- ExpressLRS has a free Bluetooth "BLE Joystick" mode, though some sims fail to detect it — [Oscar Liang](https://oscarliang.com/expresslrs-bluetooth-joystick/)
- A Betaflight flight controller can act as a USB joystick (`set usb_hid_cdc = on`), giving a wireless link through the pilot's own receiver — [Oscar Liang](https://oscarliang.com/betaflight-fc-fpv-simulator)
- Community bridges turn an ELRS link into a joystick — [elrs-joystick-control](https://github.com/kaack/elrs-joystick-control)
- Sims increasingly accept real Betaflight settings: Uncrashed matches Betaflight throttle mid/expo/hover behaviour, and hobby sims accept a pasted CLI `diff` or a live Configurator connection — [Steam](https://store.steampowered.com/app/1682970/Uncrashed_FPV_Drone_Simulator/); [ShramkoGSFPV](https://github.com/AndriiShramko/ShramkoGSFPV); [cmpsmn/fpv-sim](https://github.com/cmpsmn/fpv-sim)

### Inferences
- With DJI gone, there is no first-party sim for the largest group of new FPV owners (Avata-class users); they are sent to third-party products.
- Importing a Betaflight `diff` to set rates is a small feature that directly supports transfer and is absent from mainstream sims as far as these sources show.

### Gaps
- No results covered the enterprise "DJI Flight Simulator", Betaflight Blackbox Explorer, rate-tuner tools or PIDtoolbox as companions to sim practice.
- Polling rates and latency of each radio-to-PC method were not found.

## 10. What unmet needs do pilots and instructors voice, and which gaps does no current product fill well?

### Takeaway
The voiced gaps are environmental and link realism (wind, video latency and breakup, damage) and better teaching; the unvoiced but evident gap is objective feedback on how the pilot is flying. Parts of the realism list were addressed only in 2026 (Liftoff's wind, Uncrashed's video simulation), and none of the consumer sims combine them with a curriculum.

### Cited Findings
- "Sims model zero wind by default" and sim wind is "approximated"; a long-standing FPV Freerider wish list asked for adjustable random wind and a beginner mode with wind — [ADP Industries (attribution approximate)](http://www.adpindustries.com/blog/best-fpv-simulator-2026/); [itch.io post](https://itch.io/post/331477/view-in-topic)
- Real video links add 20-40 ms (analog) or 15-30 ms (digital) of latency, and analog runs at about 30 FPS with breakup; one guide advises locking the sim to 60 FPS so it does not train reliance on visual information a real feed lacks — [ADP Industries (attribution approximate)](http://www.adpindustries.com/blog/best-fpv-simulator-2026/)
- Sims do not reproduce battery sag, damaged props, wind around buildings or radio-link latency; camera FOV and depth differ from real cameras; crashing costs nothing — [Fly Away Simulation](https://flyawaysimulation.com/ask/answers/best-free-drone-flight-simulators/); [UAVModel transfer guide](https://blog.uavmodel.com/fpv-simulator-training-liftoff-vs-velocidrone-vs-uncrashed-which-actually-translates-to-real-flying-2026-guide/)
- Older requests include FOV above 100 degrees, a minimal OSD with artificial horizon, and practice following moving targets — [itch.io post](https://itch.io/post/331477/view-in-topic)
- One developer built a new sim because others "were not configurable enough and felt different from real flying" — [Whirlwind FPV](https://restless-gamedev.itch.io/whirlwind-fpv-flight-simulator)
- An open-source project has an open issue to improve RF simulation, signal feedback and GPS rescue — [FPVManager issue #130](https://github.com/CodefrogCF/FPVManager/issues/130)
- Recent partial answers: Liftoff 1.7.0 (Feb 2026) added dynamic wind and lens effects; Uncrashed 3.0 (Oct 2026) improved analog and digital video simulation and added Turtle Mode — [Liftoff news](https://www.liftoff-game.com/news); [DroneCamps](https://dronecamps.com/news/uncrashed-fpv-simulator-physics-3-tiny-whoops)
- Online dependence is a demonstrated risk: DRL players lost progress, leaderboards, custom maps and saved settings when servers closed — [Community server project](https://github.com/Mr-milky-way/Drone-Racing-League-Community-Server)
- Platform coverage is uneven: FPV.SkyDive and Freerider run on Windows, macOS and Linux, Liftoff: Micro Drones on Linux, DCL on Windows and macOS, FeelFPV only on Apple devices — [Steam](https://store.steampowered.com/app/1278060/FPV_SkyDive__FPV_Drone_Simulator/); [itch.io](https://fpv-freerider.itch.io/fpv-freerider-recharged); [Vaporlens](https://vaporlens.app/app/1432320/liftoff_micro_drones); [SteamPeaks](https://steampeaks.com/app/964570/dcl-the-game); [App Store](https://apps.apple.com/us/app/id6474666661)

### Inferences
Gaps that no current product fills well, in rough order of opportunity for a training-focused sim:
- **Objective skill feedback.** No consumer sim scores stick smoothness, throttle control or line quality, or tells the pilot what to fix; the nearest features are ghosts, lap times and a stick-trace CSV in one open-source sim.
- **A real curriculum with pass criteria.** The largest mission set (DRL) is offline, VelociDrone has none, and Liftoff's is mixed; only FlightDivision is built around ordered lessons, and its depth is unverified.
- **A managed path over the acro cliff.** Every sim offers angle/horizon and then a hard switch; no graded assist was found.
- **Guided radio onboarding.** Calibration and controller detection are recurring failure points with no sim praised for solving them.
- **Link and video realism outside military products.** Latency, breakup, range falloff and failsafe behaviour are standard in UFDS and MVRsimulation but only starting to appear in consumer sims.
- **Disturbances as training content.** Wind, battery sag and prop damage exist piecemeal (Liftoff wind, UFDS battery modelling) rather than as selectable drills.
- **Zero-install, cross-platform access.** Browser delivery with real radio support is nearly uncontested and sidesteps the Windows-centric, GPU-heavy profile of Uncrashed and TRYP.
- **Transparent, verifiable physics.** No commercial sim publishes its parameters or tick rate; importing a real Betaflight `diff` is confined to hobby projects.
- **Offline-first persistence.** The DRL shutdown argues for local saves and no mandatory account.
- **Credible micro/whoop physics**, a noted weakness in Liftoff: Micro Drones that Uncrashed only addressed in October 2026.

### Gaps
- Pilot wish lists are drawn from blog guides, Steam threads and one 2017 itch.io thread; no current Reddit or IntoFPV request threads were retrieved, so demand strength for each item is unquantified.
- No instructor or flight-school statements about what they want from sims were found.
- Demand for replay analysis, real-world-scale maps and realistic damage specifically was not evidenced beyond the general statements above.
