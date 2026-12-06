# Verification of scientific-paper and training-program claims (FPV drone training simulator design)

> **Status: nothing was verified. No source page could be opened in this session (6 December 2026).**
>
> - Six fetch attempts were made, covering all four permitted hosts (arxiv.org three times, www.mdpi.com, mwi.westpoint.edu, rpg.ifi.uzh.ch once each). Every one failed with the same DNS error (`getaddrinfo ENOTFOUND <host>`).
> - The session's environment settings do list all four hosts as allowed, so the allow-list is not the cause. The fetch tool on this machine appears not to pick up the updated network rules.
> - One attempt to fetch an arXiv page from the shell through the session's proxy was refused by the permission system and was not retried by any other route.
> - No web searches were run and no host outside the four was contacted.
>
> Consequence: every claim below is **UNVERIFIABLE (page not reachable)**. There are no CONFIRMED and no CORRECTED items, and no NEW facts. All numbers in the earlier notes keep their existing status: reported by search-result summaries, not checked against the primary text. This file therefore serves as a claim inventory and a checklist for a repeat pass.
>
> "Recorded at" gives file and line in the existing notes (`sim` = sim_to_real_transfer.md, `cur` = training_curriculum.md, `exs` = existing_simulators.md, `tech` = tech_stack_and_graphics.md, `fdm` = flight_dynamics_model.md, which appeared while this pass was running and cites no page on the four permitted hosts).

## Pfeiffer & Scaramuzza 2021 (visual processing and control) and the UZH professional-vs-beginner study

### Takeaway
Not verified: neither the arXiv pages nor the UZH PDF could be opened. The pilot count, gaze-ahead figures, 220 ms latency and the expert/beginner comparison all remain as reported by search summaries.

### Cited Findings
All items UNVERIFIABLE. Each is the claim as currently recorded, with the page that needs to be opened.

"Human-Piloted Drone Racing: Visual Processing and Control" (IEEE RA-L 2021):
- UNVERIFIABLE: 21 experienced FPV pilots (recorded at sim:19, cur:207) — [arXiv:2103.04672](https://arxiv.org/abs/2103.04672); [UZH PDF](https://rpg.ifi.uzh.ch/docs/RAL21_Pfeiffer.pdf)
- UNVERIFIABLE: simulator described as "a realistic drone-racing simulator" (sim:19) and as "DRL-based sim" (cur:207); the two notes do not agree on a name — [arXiv:2103.04672](https://arxiv.org/abs/2103.04672)
- UNVERIFIABLE: first fixations on an upcoming gate on average 1.5 s and 16 m before reaching it (sim:19, sim:187, cur:152, cur:207) — [arXiv:2103.04672](https://arxiv.org/abs/2103.04672)
- UNVERIFIABLE: average visual-motor response latency 220 ms, described as gaze to commanded flight direction (sim:19, sim:143, cur:207) — [arXiv:2103.04672](https://arxiv.org/abs/2103.04672)
- UNVERIFIABLE: gaze held on the inside of the upcoming path in turns, climbs and descents (sim:19, cur:152, cur:207) — [arXiv:2103.04672](https://arxiv.org/abs/2103.04672)
- UNVERIFIABLE: before collisions, first fixations on the gate tended to come later (cur:152); analysis of the 2 s before the first collision of a lap against matched no-collision intervals (cur:208) — [UZH PDF](https://rpg.ifi.uzh.ch/docs/RAL21_Pfeiffer.pdf)
- UNVERIFIABLE: performance measures were number of laps, fastest lap time, maximum velocity and number of collisions, with task-specific improvement over time (cur:208) — [UZH PDF](https://rpg.ifi.uzh.ch/docs/RAL21_Pfeiffer.pdf)
- UNVERIFIABLE: journal reference IEEE RA-L 6(2):3467-3474 and public dataset (sim:19, cur:207) — [arXiv:2103.04672](https://arxiv.org/abs/2103.04672)

"Expertise Affects Drone Racing Performance" (arXiv, September 2021):
- UNVERIFIABLE: 5 professional vs 5 beginner pilots on a real-world track with large-scale motion tracking (sim:20, cur:210) — [arXiv:2109.07307](https://arxiv.org/abs/2109.07307)
- UNVERIFIABLE: quoted result that professionals "consistently outperform beginner pilots by achieving faster lap times, higher velocity, and more efficiently executing the challenging maneuvers" (cur:210) — [arXiv:2109.07307](https://arxiv.org/abs/2109.07307)
- UNVERIFIABLE: professionals defined by championship podiums 2018-2021 (cur:210) — [arXiv:2109.07307](https://arxiv.org/abs/2109.07307)
- UNVERIFIABLE: professionals fly "more optimal racing lines"; the notes attribute this to secondary summaries, not to the paper (sim:20, cur:210) — [arXiv:2109.07307](https://arxiv.org/abs/2109.07307)

Related:
- UNVERIFIABLE: Pfeiffer, Wengeler, Loquercio & Scaramuzza 2022 used gaze and trajectory data from 18 human pilots (sim:21) — [arXiv:2201.02569](https://arxiv.org/abs/2201.02569)

### Inferences
- The coaching cue derived in the notes ("look at the next gate as you pass this one", using 1.5 s / 16 m as an expert reference, cur:157) and the design conclusion that the transferable skill is anticipatory visual planning (sim:46) both rest on figures that are still unchecked. They should stay worded as "reported".
- The notes hold no effect sizes and no statement of how stick inputs differ with skill, so the report cannot yet say which measurable control-input features separate experts from novices.

### Gaps
- Not answered, because the pages were unreachable: simulator name and display type (monitor or goggles), frame rate, eye tracker, simulated drone parameters and camera tilt, track layouts, whether the 220 ms figure applies to all four stick axes, any relation between gaze/control inputs and lap time.
- Not answered for the expertise study: per-group values, statistical tests, effect sizes, which metrics did not differ, drone used, track size, stated limitations.
- The notes state "no novice gaze baseline in FPV was found" (cur:237); this pass could not check whether the 2021 expertise study includes one.

## Quadrotor parameters and simulation details in Swift, Agilicious, NeuroBEM, Faessler et al. and Flightmare

### Takeaway
Not verified: none of the five papers could be opened. Every paper-derived parameter in the flight-dynamics note is that note's own "[RECALL - unverified]" entry and stays unverified; only its Flightmare values were read from source code, and those were not compared with the Flightmare paper.

### Cited Findings
All UNVERIFIABLE. The values are quoted from flight_dynamics_model.md exactly as recorded there, where they are already tagged "[RECALL - unverified]".

Agilicious (Foehn et al., Science Robotics 2022):
- UNVERIFIABLE: "Kingfisher" research quad mass 0.752 kg; motor positions (+/-0.075, +/-0.10) m; J = diag(2.5e-3, 2.1e-3, 4.3e-3) kg m^2; thrust map 1.5625e-6 N/(rad/s)^2; torque/thrust ratio 0.022 m; motor time constant 0.033 s; maximum motor speed 2800 rad/s (fdm:52, fdm:101) — [arXiv:2307.06100](https://arxiv.org/abs/2307.06100)
- UNVERIFIABLE: body drag linear plus cubic in body velocity plus an induced term, linear coefficients about (0.26, 0.28, 0.42) N s/m (fdm:144) — [arXiv:2307.06100](https://arxiv.org/abs/2307.06100)
- UNVERIFIABLE: simulator is rigid body + first-order motor + quadratic or blade-element-momentum propeller model + body drag + optional NeuroBEM residual, with Euler / symplectic Euler / RK4 at about 1 kHz and a Betaflight-like rate loop (fdm:374) — [arXiv:2307.06100](https://arxiv.org/abs/2307.06100)

Faessler, Franchi & Scaramuzza (IEEE RA-L 2018):
- UNVERIFIABLE: rotor drag linear in body-frame velocity; identified values d_x = 0.544, d_y = 0.386, d_z = 0 1/s, k_h = 0.009 1/m for a roughly 0.6-0.8 kg quad at 0-10 m/s (fdm:137-143) — [arXiv:1712.02402](https://arxiv.org/abs/1712.02402)

NeuroBEM (Bauersfeld et al., RSS 2021):
- UNVERIFIABLE: blade-element-momentum model plus a neural network for residual forces and torques; trained on flights up to about 18 m/s and 47 m/s^2; roughly halves force/torque prediction error against quadratic and rotor-drag baselines at high speed (fdm:375) — [arXiv:2106.08015](https://arxiv.org/abs/2106.08015)

Swift (Kaufmann et al., Nature 2023):
- UNVERIFIABLE: vehicle about 870 g with about 35 N static thrust (thrust-to-weight about 4), race speeds around 100 km/h; policy outputs collective thrust and body rates at 100 Hz; simulator uses a BEM-derived thrust/torque model, polynomial body aerodynamics, first-order motors and a model of the Betaflight rate controller, with data-driven residuals from about a minute of real flight (fdm:376) — [RPG publications](https://rpg.ifi.uzh.ch/publications.html)
- UNVERIFIABLE on the permitted hosts: race facts recorded elsewhere (15 of 25 races won, three named champions, over 100 km/h, fastest lap about 0.5 s ahead, one week of human practice, policy trained in simulation, 75 m lap in a 30 x 30 x 8 m volume; sim:22, cur:211). They cite the UZH news site, Springer and PMC, none of which is a permitted host — [RPG publications](https://rpg.ifi.uzh.ch/publications.html)

Flightmare (Song et al.):
- UNVERIFIABLE against the paper: defaults of mass 0.73 kg, arm length 0.17 m, inertia heuristic J = (m/12) arm^2 diag(4.5, 4.5, 7), torque/thrust ratio 0.016 m, thrust polynomial T = 1.3298e-6 w^2 + 0.0038361 w - 1.7690, motor time constant 0.05 s in code, RK4 with maximum step 2.5 ms, no aerodynamic drag (fdm:17, fdm:69, fdm:74, fdm:132, fdm:359). The flight-dynamics note read these from the public source code at GitHub, so they describe the code; whether the paper states the same values was not checked — [arXiv:2009.00563](https://arxiv.org/abs/2009.00563)
- UNVERIFIABLE: Flightmare runs on Unity and decouples physics from rendering, cited to a different paper (exs:282) — [arXiv:2209.11094](https://arxiv.org/pdf/2209.11094)

### Inferences
- The flight-dynamics note's recommended 5-inch inertia and motor time constant are bracketed partly by the recalled Agilicious values (fdm:13, fdm:45, fdm:101). Those recommendations therefore rest on unchecked numbers at their upper bound.
- The design conclusion that sims which achieved sim-to-real transfer ran a model of the real rate controller in the loop (fdm:377) depends on the recalled Swift and Agilicious descriptions and is unconfirmed.

### Gaps
- Not checked for any paper: inertia tensor, arm length, maximum thrust per motor, thrust-to-weight ratio, motor time constant, thrust and torque coefficients, rotor drag coefficients, maximum speeds reached, simulation timestep, integrator, list of modelled aerodynamic effects.
- The arXiv identifiers above for Agilicious, Faessler et al. and NeuroBEM are the ones given in the flight-dynamics note; the Flightmare identifier comes from the model's background knowledge. None was opened, so treat them as starting points. The Swift paper is believed not to be on arXiv; look for it in the RPG publication list. Two further RPG papers likely to carry racing-quadrotor parameter tables, also unchecked: arXiv 2108.04537 (time-optimal waypoint flight) and arXiv 2310.10943 (optimal control versus reinforcement learning).
- No additional numbers from memory were entered here, because this file is a verification record and recollection would be mistaken for checked values.

## Somerville et al. 2024 (Drones 8(11):640) and other MDPI papers on simulator training

### Takeaway
Not verified: the MDPI page could not be opened, so the meaning of the 32% figure, the sample size, the control mode and the limitations are all still unknown.

### Cited Findings
- UNVERIFIABLE: Somerville, Lynar, Joiner & Wild (UNSW Canberra), "Use of Simulation for Pre-Training of Drone Pilots", Drones 2024, 8(11), 640 (sim:17) — [Drones 8(11):640](https://www.mdpi.com/2504-446X/8/11/640)
- UNVERIFIABLE: "true-experimental design" measuring accuracy, efficiency and perceived workload (sim:17) — [Drones 8(11):640](https://www.mdpi.com/2504-446X/8/11/640)
- UNVERIFIABLE: simulator-trained participants improved in real flight, "reflected in a 32% reduction in mean final displacement" (sim:12, sim:17) — [Drones 8(11):640](https://www.mdpi.com/2504-446X/8/11/640)
- UNVERIFIABLE: novices in teleoperation "make more frequent movements", indicating less precise control; the notes already mark this attribution as inferred (cur:153). The cited link uses the bare host mdpi.com, which is not on the allow-list; the www form is the one to try — [Electronics 14(10):1923](https://www.mdpi.com/2079-9292/14/10/1923)
- UNVERIFIABLE: a 2026 Electronics paper compared virtual and physical UAV training with 60 flight-naive students (30/30), quasi-experimental, result direction not retrieved (sim:18). It is cited by DOI on a host that is not permitted; the MDPI address below is derived from the DOI pattern and was not tested — [Electronics 15(18):4133](https://www.mdpi.com/2079-9292/15/18/4133)

### Inferences
- The notes' summary line "one small-drone pre-training experiment (32% accuracy gain)" (sim:12) converts "32% reduction in mean final displacement" into "accuracy gain" without knowing what displacement was measured or which groups were compared. That wording goes beyond what has been confirmed.
- Until the control mode is known, the study cannot be counted as evidence about acro/rate-mode FPV flying. The notes already say this (sim:50-51) and it still holds.

### Gaps
- Unknown: sample size and group sizes, randomisation, participants' prior experience, simulator software, real drone, line-of-sight or FPV, stabilised or manual mode, flight task, definition of "final displacement", comparison behind the 32%, raw means, p-values, effect sizes, simulator training time, workload results, authors' limitations.
- Unknown for Electronics 15(18):4133: direction and size of the result.

## West Point Modern War Institute article on Killhouse Academy

### Takeaway
Not verified: the article could not be opened. The simulator gate (hover, yaw without drift, precision landing), the Liftoff attribution and the early introduction of signal degradation remain as reported by search summaries.

### Cited Findings
All from one article, all UNVERIFIABLE — [MWI: Dispatch from Killhouse](https://mwi.westpoint.edu/dispatch-from-killhouse-ukraines-lessons-for-us-army-drone-training/)
- UNVERIFIABLE: six-day "FPV Pro Course" (sim:218, cur:79, cur:183).
- UNVERIFIABLE: students are tested on the Liftoff simulator first ("immediately" in cur:183) and must show stable hover, controlled yaw without drift and precision landings before flying live aircraft (sim:218, sim:263, cur:79, cur:183, cur:316).
- UNVERIFIABLE: a later gate required holding a stable hover near a target (cur:79).
- UNVERIFIABLE: the course introduces signal degradation and visual clutter early (sim:162, sim:218).
- UNVERIFIABLE: the gate is performance-based, not hour-based, and the author recommends the US Army adopt a performance-based simulator gate (sim:218, sim:227, sim:263, sim:282).
- UNVERIFIABLE: emphasis on steady hovering for extended periods, flying low and flying inside buildings; launched early 2024, four sites by early 2025 (cur:183). This bullet cites three sources together, so which facts come from the MWI article is itself unknown.

### Inferences
- The two notes label this source differently: "[GOV/MIL analysis]" in sim:218 and "[NEWS]" in cur:79 and cur:183. The article's authorship and any disclaimer should be read before the report describes it as an official military position.
- The proposed "link latency / degraded-link" game setting (sim:162) is justified partly by the claim that Killhouse introduces degradation early. That justification is unconfirmed.

### Gaps
- Unknown: author and date, day-by-day sequence, simulator hours before or during the course, what form the signal degradation takes (video noise, control-link loss, jamming) and on which day, drone sizes, control mode, class size, pass rate.

## Other arXiv papers cited for latency, feedback and human performance

### Takeaway
Not verified: no arXiv page could be opened, so none of the headline latency or performance figures has been checked.

### Cited Findings
All UNVERIFIABLE.
- "Embodied Flight with a Drone": latency must be below 30-50 ms to be perceived as instantaneous (cited from prior work); the paper's own FPV setup measured 48 ms (sim:146) — [arXiv:1707.01788](https://arxiv.org/abs/1707.01788)
- Drone-communications paper: manual control needs latency "on the order of tens of milliseconds"; H.264 adds about 50 ms; a naive capture-encode-decode chain exceeds 120 ms (sim:134) — [arXiv:1711.07668](https://arxiv.org/abs/1711.07668)
- Vision-based teleoperation under network latency (lane-keeping, not flight): stable at 75 ms, clear instability by 150 ms, widespread collapse by 225 ms (sim:147) — [arXiv:2603.06850](https://arxiv.org/abs/2603.06850)
- DJI Tello end-to-end video latency 174.5 ms (sim:133) — [arXiv:2503.06890](https://arxiv.org/abs/2503.06890)
- Mouse-cursor study of sudden control-display gain change, baseline-perturbation-return design; no result recorded (sim:312) — [arXiv:2306.00580](https://arxiv.org/abs/2306.00580)
- Adaptive multimodal feedback for quadrotor teleoperation, building on signal-temporal-logic skill scoring (cur:212) — [arXiv:2405.15982](https://arxiv.org/abs/2405.15982)
- Gaze measures can "quantify progress of novice operators" in UAV field work (cur:214) — [arXiv:2210.14910](https://arxiv.org/abs/2210.14910)
- Handheld motion controller connectable to Liftoff and VelociDrone "for initial pilot training and familiarity" (sim:23) — [arXiv:2504.09510](https://arxiv.org/abs/2504.09510)
- Lower priority, technical rather than human-performance (exs:275, exs:282, tech:369): [arXiv:2602.07264](https://arxiv.org/abs/2602.07264), [arXiv:2209.11094](https://arxiv.org/abs/2209.11094), [arXiv:2103.02142](https://arxiv.org/abs/2103.02142), [arXiv:2606.08039](https://arxiv.org/abs/2606.08039), [arXiv:2504.00445](https://arxiv.org/abs/2504.00445)

### Inferences
- The notes' latency conclusion (a sim at 90-120 fps sits inside the latency envelope of real hardware, sim:125) depends mainly on practitioner and NASA sources that were outside this pass. Of the arXiv figures, only the 30-50 ms "instantaneous" threshold and the 75/150/225 ms teleoperation thresholds carry weight in that argument, and both are unchecked. The second is a driving task.

### Gaps
- For each paper: whether the headline figure is the paper's own measurement or a figure it quotes from earlier work, the task and sample it was measured on, and whether it applies to manual flight.

## How to complete this pass

### Takeaway
The allow-list is already correct; the remaining obstacle is that this machine's fetch tool does not resolve the allowed hosts. A fresh session on the same environment, or explicit permission to fetch these four hosts from the shell through the session proxy, should be enough.

### Cited Findings
- None. This section records session conditions, not source material.

### Inferences
- Because the environment settings changed while this machine was already running, a newly started session on the same environment is the most likely way to get a fetch tool that honours the four allowed hosts.
- The allow-list contains the exact hosts arxiv.org, www.mdpi.com, mwi.westpoint.edu and rpg.ifi.uzh.ch. Links in the notes that use the bare host mdpi.com, or DOI links, will not work even after the fix; use the www.mdpi.com forms listed above.

### Gaps
- Whether a new session actually restores fetching was not tested here.
