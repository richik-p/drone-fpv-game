# Flight dynamics model and Betaflight-style flight-controller model for a real-time FPV racing/freestyle quadcopter simulator

> **Research conditions (read first).** This session could only reach public GitHub raw content and package registries. `arxiv.org`, `nature.com`, `betaflight.com`, `oscarliang.com`, `miniquadtestbench.com`, `wikipedia.org` and `rpg.ifi.uzh.ch` did not resolve (outside the session network allowlist), and the shared web-search budget ran out after two searches. Consequences:
> - Everything under **Cited Findings** was read directly this session, almost all of it from source code or docs at a pinned Git tag (Betaflight 4.3.2, 4.4.3, 4.5.2, 2025.12.1, 2026.6.1, 2026.12.1; Flightmare, gym-pybullet-drones, AirSim, RotorS, FlightGoggles, RotorPy, GymFC, UZH data_driven_mpc, ArduPilot and PX4 docs). A few items come from one web-search result summary and are marked "(search snippet)".
> - The papers (Faessler 2018, NeuroBEM 2021, Agilicious 2022, Swift/Nature 2023, Mahony 2012, Cheeseman-Bennett), thrust-stand databases, LiPo data and anything on VelociDrone/Liftoff could **not** be fetched. Where I state something from those, it is in **Inferences**, tagged **[RECALL - unverified]**, with the canonical reference so it can be checked. Numbers I synthesized myself are tagged **[ESTIMATE]** with the working shown.
> - Units are SI unless stated. Betaflight internal units are deg/s and "PID sum" units (1000 = full motor range).

---

## 1. Rigid-body model: 6-DOF equations, X-configuration mixing, mass / geometry / inertia

### Takeaway
Every open simulator examined uses the same Newton-Euler rigid body with quaternion attitude and `omega_dot = J^-1 (tau - omega x J omega)`; the differences are all in the force/torque models. No directly measured inertia tensor for a 650-700 g 5-inch FPV quad was retrievable, so the 5-inch inertia below is an estimate bracketed by a verified 391 g racing-quad digital twin and (recalled) the 752 g UZH research quad.

### Cited Findings
- Flightmare state derivative: `p_dot = v`; `q_dot = 0.5 * Q_right([0, omega]) * q` (i.e. `q_dot = 0.5 * q (x) [0, omega]`, body-frame rates); `v_dot = a`; `omega_dot = J^-1 * (tau_body - omega x (J * omega))`. — [flightmare quadrotor_dynamics.cpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/dynamics/quadrotor_dynamics.cpp)
- Flightmare defaults: mass 0.73 kg, arm length 0.17 m, motor positions `t_BM = arm_l * sqrt(0.5) * [[1,-1,-1,1],[-1,-1,1,1],[0,0,0,0]]` (X layout), inertia heuristic `J = (m/12) * arm_l^2 * diag(4.5, 4.5, 7)`, torque/thrust ratio `kappa = 0.016` m, body-rate limit 6 rad/s per axis. — [flightmare quadrotor_dynamics.cpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/dynamics/quadrotor_dynamics.cpp), [quadrotor_env.yaml](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/configs/quadrotor_env.yaml)
- gym-pybullet-drones explicit-dynamics mode for X frames: `tau_x = +/-(F0 + F1 - F2 - F3) * L/sqrt(2)`, `tau_y = (-F0 + F1 + F2 - F3) * L/sqrt(2)`, `tau_z = -tz0 + tz1 - tz2 + tz3` with `tz_i = KM * rpm_i^2`; then `tau -= omega x (J omega)`; `omega_dot = J^-1 tau`; world acceleration `= R*[0,0,sum F]/m - g`. — [gym-pybullet-drones BaseAviary.py](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/envs/BaseAviary.py)
- gym-pybullet-drones "racer" model: mass 0.830 kg, arm 0.109 m, Ixx = Iyy = Izz = 3.113e-3 kg m^2, kf = 8.47e-9 N/RPM^2, km = 2.13e-11 N m/RPM^2, thrust-to-weight 4.17, max speed 200 km/h. Its `prop_radius="12.7e-2"` (12.7 cm) looks like a 5-inch *diameter* entered as a radius. — [racer.urdf](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/assets/racer.urdf)
- GymFC "NF1" 5-inch racing-quad digital twin (Gazebo SDF): motors at (+/-0.0805, +/-0.070) m, i.e. 213 mm diagonal motor-to-motor; link masses frame 66 g, battery 194 g, motors 20 g each, props 5.11 g each, FC stack 30.5 g; single prop inertia about its axis `izz = 4.24e-6` kg m^2. — [gymfc nf1 model.sdf](https://github.com/wil3/gymfc/blob/master/examples/gymfc_nf/twins/nf1/model.sdf)
- FlightGoggles (MIT drone-racing sim) vehicle: mass 1.0 kg, I = diag(0.0049, 0.0049, 0.0069) kg m^2, moment arm 0.08 m, motor rotational inertia 6.62e-6 kg m^2, max prop speed 2200 rad/s. — [FlightGoggles drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml)
- RotorS AscTec Hummingbird: mass 0.68 kg (+4 rotors of 9 g), arm 0.17 m, rotor radius 0.10 m, I = diag(0.007, 0.007, 0.012) kg m^2. — [hummingbird.xacro](https://github.com/ethz-asl/rotors_simulator/blob/master/rotors_description/urdf/hummingbird.xacro)
- UZH data_driven_mpc simulated quad: mass 1.0 kg, J = (0.03, 0.03, 0.06) kg m^2, arm 0.235 m, max thrust 20 N per motor, yaw torque arm `c = 0.013` m. — [data_driven_mpc quad_3d.py](https://github.com/uzh-rpg/data_driven_mpc/blob/main/ros_gp_mpc/src/quad_mpc/quad_3d.py)
- Small-quad proxy for a tiny whoop (Crazyflie 2.x): mass 0.027 kg, arm 0.0397 m, I = (1.4e-5, 1.4e-5, 2.17e-5) kg m^2, kf = 3.16e-10 N/RPM^2, km = 7.94e-12 N m/RPM^2, thrust-to-weight 2.25, max speed 30 km/h, prop radius 23.1 mm. — [cf2x.urdf](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/assets/cf2x.urdf). RotorPy uses 0.030 kg, I = (1.43e-5, 1.43e-5, 2.89e-5), max rotor speed 2500 rad/s. — [rotorpy crazyflie_params.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/vehicles/crazyflie_params.py)
- AirSim builds inertia as a uniform central box (`m_box/12 * (a^2 + b^2)` per axis) plus four point-mass motor assemblies (`m_motor * r_perp^2`); its default quad is 1.0 kg, arm 0.2275 m, 55 g per motor assembly. — [AirSim MultiRotorParams.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/vehicles/multirotor/MultiRotorParams.hpp)
- Betaflight Quad-X mixer table, columns (throttle, roll, pitch, yaw): motor 1 rear-right `{1, -1, +1, -1}`, motor 2 front-right `{1, -1, -1, +1}`, motor 3 rear-left `{1, +1, +1, +1}`, motor 4 front-left `{1, +1, -1, -1}`. The yaw PID sum is negated before mixing unless `yaw_motors_reversed` is set. — [betaflight mixer_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer_init.c), [mixer.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer.c)

### Inferences
- **Recommended equations (body frame x forward, y left, z up; world z up).** State `x = [p, v, q, omega, Omega_1..4]`:
  ```
  p_dot     = v
  v_dot     = [0,0,-g] + (1/m) * R(q) * (F_thrust + F_rotor_drag + F_body_drag)   (+ wind via airspeed)
  q_dot     = 0.5 * q (x) [0, omega]          ; renormalize q every step
  omega_dot = J^-1 * ( tau - omega x (J*omega + h_rotors) )
  h_rotors  = sum_i s_i * J_r * Omega_i * z_B          (gyroscopic term; s_i = +1 CCW, -1 CW seen from above)

  F_thrust  = [0, 0, sum_i T_i]
  tau_x     =  sum_i y_i * T_i                 (roll;  left motors up -> roll right)
  tau_y     = -sum_i x_i * T_i                 (pitch; rear motors up -> nose down)
  tau_z     =  sum_i ( -s_i * kappa * T_i  -  s_i * J_r * Omega_dot_i )   (prop drag reaction + rotor acceleration reaction)
  ```
  This is the Flightmare / gym-pybullet-drones form (cited above) plus the rotor-inertia terms that FlightGoggles parameterizes (`motor_rotational_inertia`).
- **Motor numbering and spin for a default Betaflight build [RECALL - unverified this session]:** "props-in": motor 1 rear-right CW, 2 front-right CCW, 3 rear-left CCW, 4 front-left CW (viewed from above). With that, `tau_z = kappa * (T_FL - T_FR - T_RL + T_RR)` is positive (yaw left) when the CW props speed up. The cited mixer table pairs rear-right + front-left against front-right + rear-left on yaw, which matches this diagonal pairing; the absolute yaw sign was not traced through the firmware.
- **GymFC NF1 composite inertia [ESTIMATE, computed here from the SDF link masses, poses and link inertias with the parallel-axis theorem]:** total mass 0.391 kg, COM 34 mm above the model origin, `I ~= diag(7.7e-4, 1.04e-3, 1.55e-3) kg m^2` (roll, pitch, yaw). Radii of gyration 44 / 52 / 63 mm.
- **5-inch freestyle quad, 650-700 g all-up [ESTIMATE].** Scaling NF1 to 680 g (heavier 33 g motors + props at the same arm positions, ~215 g 6S pack, ~200 g more frame/electronics near the centre), and independently a point-mass build-up (4 x 37 g at (+/-0.078, +/-0.078) m, 215 g battery, 250 g central body), both give about `I ~= (1.2e-3, 1.8e-3, 2.6e-3)`. The Flightmare heuristic with m = 0.68, arm 0.11 m gives `(3.1e-3, 3.1e-3, 4.8e-3)`, which is the high end. **Use `J = diag(1.4e-3, 1.9e-3, 2.9e-3) kg m^2`, plausible range Ixx 1.2-2.5e-3, Iyy 1.7-3.0e-3, Izz 2.6-4.5e-3.** Pitch inertia exceeds roll inertia because battery, camera and stack lie along the x axis.
- **Geometry [ESTIMATE]:** 5-inch frames are roughly 210-230 mm motor-to-motor diagonal; NF1's 213 mm is the one verified data point. Use motor coordinates (+/-0.078, +/-0.078) m for a true-X 220 mm frame, or NF1's (+/-0.0805, +/-0.070) for a stretched-X racer.
- **Inertia matters less than motor lag for "feel" [ESTIMATE].** With two motors at 15.7 N and two near zero, roll torque is about `2 * 15.7 * 0.078 = 2.4 N m`, so `alpha = 2.4 / 1.4e-3 ~= 1750 rad/s^2 ~= 100,000 deg/s^2`: 700 deg/s would be reached in ~7 ms if thrust were instantaneous. A 30 ms motor time constant therefore dominates the rate-step response; a +/-40 % inertia error is second order.
- **Rotor-acceleration yaw torque is as large as the aerodynamic yaw torque [ESTIMATE].** `J_r * Omega_dot = 6e-6 * (2000 rad/s / 0.05 s) = 0.24 N m` per motor during a fast spin-up, versus `kappa * T_max = 0.016 * 15.7 = 0.25 N m` steady. Include the `J_r * Omega_dot` term or yaw will feel too slow to start and stop.
- **Net gyroscopic term is small:** one rotor at 20,000 RPM carries `6e-6 * 2094 = 0.013 N m s`, and the four cancel when speeds are equal; keep the term (it is cheap) but it is not something pilots notice.
- **Tiny whoop (65-75 mm) [ESTIMATE, Crazyflie numbers above as the verified proxy]:** 65 mm brushless whoop with 1S 300 mAh about 25-30 g, half-diagonal 0.0325 m, 31 mm props, `I ~= (1.0-1.4e-5, 1.0-1.4e-5, 1.6-2.2e-5)`; 75 mm about 35-45 g, 40 mm props, roughly 1.6x those inertias. Thrust-to-weight roughly 3-4:1.
- **3-inch cinewhoop [ESTIMATE]:** about 250-400 g all-up with a 4S 650-850 mAh pack (more with an action camera), 140-160 mm diagonal, ducted 3-inch props, thrust-to-weight about 3-5:1, `I ~= (5-8e-4, 6-9e-4, 1.0-1.5e-3)` from `m * k^2` with k = 40-55 mm. Ducts add drag and make it far more sensitive to wind than a 5-inch.
- **UZH/Agilicious "Kingfisher" 5-inch research quad [RECALL - unverified; reference: Foehn et al., Science Robotics 2022, arXiv:2307.06100]:** mass 0.752 kg, motor positions (+/-0.075, +/-0.10) m, `J = diag(2.5e-3, 2.1e-3, 4.3e-3)`, thrust map 1.5625e-6 N/(rad/s)^2, kappa 0.022 m, motor tau 0.033 s, max motor speed 2800 rad/s. It carries a compute board and has wider arms than an FPV frame, so treat it as an upper bound on inertia.

### Gaps
- No measured (bifilar-pendulum or CAD) inertia tensor for a specific 650-700 g FPV freestyle 5-inch frame was retrieved; the recommended values are estimates.
- Mahony, Kumar & Corke (2012, doi:10.1109/MRA.2012.2206474) could not be fetched; the equations above are from simulator source code that follows the same formulation.
- Tiny-whoop and cinewhoop masses, geometry and inertias are estimates; no primary source was reachable.
- The Agilicious repository returned 404 on raw GitHub (it appears access-gated), so its parameter files were not verified.

---

## 2. Propulsion: thrust/torque vs RPM, static thrust data, thrust vs airspeed, motor response, throttle non-linearity

### Takeaway
`T = kT * Omega^2` and `Q = kappa * T` with a first-order RPM lag is the universal baseline; for a 2207 ~1950 KV motor on 6S with a 5.1-inch tri-blade, the one thrust-stand data set retrieved implies `kT ~= 1.5e-6 N/(rad/s)^2`, about 15.7 N (1.6 kgf) and ~31,000 RPM per motor at full throttle, and a static thrust-to-weight of about 9.4:1 at 680 g. Command-to-thrust is strongly non-linear (about 55 % quadratic for 5-inch props), which Betaflight leaves uncompensated by default.

### Cited Findings
- Quadratic thrust law in code: RotorS `thrust = motor_constant * omega^2` and reaction torque `= thrust * moment_constant` (Hummingbird 8.54858e-6 N s^2/rad^2, 0.016 m, max 838 rad/s). — [RotorS gazebo_motor_model.cpp](https://github.com/ethz-asl/rotors_simulator/blob/master/rotors_gazebo_plugins/src/gazebo_motor_model.cpp), [hummingbird.xacro](https://github.com/ethz-asl/rotors_simulator/blob/master/rotors_description/urdf/hummingbird.xacro)
- Flightmare fits thrust as a quadratic polynomial in motor speed, `T = 1.3298e-6 * w^2 + 0.0038361 * w - 1.7690` (N, rad/s), giving 11.2 N at 2000 rad/s and 21.7 N at 3000 rad/s; motor speed limits 150-2000 rad/s in code (150-3000 in the YAML). — [flightmare quadrotor_dynamics.cpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/dynamics/quadrotor_dynamics.cpp), [quadrotor_env.yaml](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/configs/quadrotor_env.yaml)
- AirSim uses the non-dimensional propeller form `T = C_T * rho * n^2 * D^4`, `Q = C_P * rho * n^2 * D^5 / (2 pi)` (n in rev/s), with C_T = 0.109919 and C_P = 0.040164 for a GWS 9x5 at 6396.7 RPM (4.18 N, 0.0556 N m). — [AirSim RotorParams.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/vehicles/multirotor/RotorParams.hpp)
- FlightGoggles: thrust coefficient 1.91e-6 N/(rad/s)^2, torque coefficient 2.6e-7 N m/(rad/s)^2, motor time constant 0.02 s. — [FlightGoggles drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml)
- GymFC NF1 racing twin: motorConstant 9.375e-7, momentConstant 0.0086 m, maxRotVelocity 2622 rad/s, rotorDragCoefficient 8e-5. — [gymfc nf1 model.sdf](https://github.com/wil3/gymfc/blob/master/examples/gymfc_nf/twins/nf1/model.sdf)
- Torque-to-thrust ratio `kappa` in other code bases: Flightmare 0.016 m, RotorS 0.016 m, data_driven_mpc 0.013 m, Crazyflie 7.94e-12/3.16e-10 = 0.025 m. — [flightmare](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/dynamics/quadrotor_dynamics.cpp), [data_driven_mpc](https://github.com/uzh-rpg/data_driven_mpc/blob/main/ros_gp_mpc/src/quad_mpc/quad_3d.py), [cf2x.urdf](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/assets/cf2x.urdf)
- Motor response models in code: RotorS first-order lag with separate constants, `timeConstantUp = 0.0125 s`, `timeConstantDown = 0.025 s` (spin-down twice as slow as spin-up). — [hummingbird.xacro](https://github.com/ethz-asl/rotors_simulator/blob/master/rotors_description/urdf/hummingbird.xacro). Flightmare exact discretization `w <- c*w + (1-c)*w_des`, `c = exp(-dt/tau)`, tau = 0.05 s in the constructor (1e-4 s, effectively off, in the shipped YAML). — [flightmare quadrotor.cpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/objects/quadrotor.cpp). RotorPy `Omega_dot = (Omega_cmd - Omega)/tau_m` with tau_m = 0.005 s (Hummingbird) and 0.072 s (Crazyflie brushed). — [rotorpy multirotor.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/vehicles/multirotor.py), [crazyflie_params.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/vehicles/crazyflie_params.py). AirSim low-passes the control signal with a 0.005 s time constant and makes thrust *linear* in that filtered signal. — [AirSim RotorActuator.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/vehicles/multirotor/RotorActuator.hpp)
- Thrust-stand data (search snippet, not opened directly): SkyStars Koko 2207 1950 KV on 6S with Gemfan 51433-3: max thrust 1605 g; at 70 % throttle about 964 g, 23.4 A, 24,050 RPM; at 50 % about 497 g at 18,301 RPM. — [firstquadcopter.com Koko 2207 review](https://www.firstquadcopter.com/reviews/skystars-koko-2207-1950kv-review/)
- (search snippet) LiG Power 2207 1950 KV, 6S, T5147-3 prop: max power (10 s) 1144 W; at 40 % throttle about 580.6 g, 8.6 A, ~18,157 RPM. — [ligpower.com 2207](https://www.ligpower.com/product/black-friday-2207-fpv-motor.html)
- (search snippet) VCI Spark 2207 Pro 1950 KV on 6S: peak current 44.73 A, max power 1073.5 W, 56 mOhm winding resistance, 0.9 A no-load, 33.3 g. — [rcdrone.top VCI 2207](https://rcdrone.top/products/vci-2207-pro-spark-motor)
- Betaflight motor-related defaults: `motor kv = 1960`, 14 poles, DShot idle `motorIdle = 550` (5.5 %), RPM limiter off by default with `rpm_limit_value = 18000`. — [betaflight pg/motor.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/pg/motor.c), [mixer_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer_init.c)
- Dynamic idle is off by default; the documented starting point for a typical 5-inch is `dyn_idle_min_rpm = 30-40`, i.e. a 3000-4000 RPM floor. — [Betaflight Dynamic-Idle.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/guides/current/Dynamic-Idle.md)
- Thrust non-linearity model used by autopilots: PX4 `rel_thrust = THR_MDL_FAC * rel_signal^2 + (1 - THR_MDL_FAC) * rel_signal` (0 = linear, 1 = quadratic; their worked example fits 0.7). — [PX4 MC PID tuning guide](https://github.com/PX4/PX4-user_guide/blob/main/en/config_mc/pid_tuning_guide_multicopter.md). ArduPilot `MOT_THST_EXPO` default 0.65, with values of 0-0.2 for ESCs that already linearize. — [ArduPilot motor-thrust-scaling.rst](https://github.com/ArduPilot/ardupilot_wiki/blob/master/copter/source/docs/motor-thrust-scaling.rst)
- Betaflight thrust linearization, 4.3 through 2025.12: `motorOutput *= 1 + TL * (1 - motorOutput)^2`, and the base throttle is pre-divided by `1 + (TL - 0.5*TL^2) * (1 - throttle)^2`, where `TL = thrust_linear/100`. Default `thrust_linear = 0` (off). — [pid.c @2025.12.1](https://github.com/betaflight/betaflight/blob/2025.12.1/src/main/flight/pid.c), [pid_init.c @2025.12.1](https://github.com/betaflight/betaflight/blob/2025.12.1/src/main/flight/pid_init.c)
- Betaflight thrust linearization, 2026.6 onward: `c(x) = x * (1 + e*(1-x)*(1 + e*(1-2x)))`, `e = thrust_linear/100` (0..1.5), throttle pre-compensation `throttle *= 1 - e*(1 - throttle)`. The code comment says this matches the model `thrust = (1-e)*m + e*m^2` to second order and that ArduPilot's per-prop values port directly: "about 55 for 5 inch, 65 for 10 inch, 75 for 20 inch+". Default still 0. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [2026.6 release notes](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/release/Betaflight-2026-6-Release-Notes.md)
- The 4.3 tuning notes list "try thrust linear at 25" (with dynamic idle at 3500-4000 RPM) as remedies under "Zero throttle instability". — [4-3-Tuning-Notes.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/tuning/4-3-Tuning-Notes.md)

### Inferences
- **Thrust coefficient from the snippet data [ESTIMATE, arithmetic on cited numbers]:** 964 gf = 9.45 N at 24,050 RPM (2518 rad/s) gives `kT = 1.49e-6`; 497 gf at 18,301 RPM gives 1.33e-6; the T5147 point gives 1.58e-6. Use **`kT = 1.5e-6 N/(rad/s)^2`, range 1.3-1.6e-6**, which agrees with Flightmare's 1.33e-6 leading coefficient.
- **Full-throttle operating point [ESTIMATE]:** 1605 gf = 15.74 N per motor; `Omega_max = sqrt(15.74 / 1.49e-6) ~= 3250 rad/s ~= 31,000 RPM` on a fresh 6S pack (no-load would be 1950 KV * 25.2 V = 49,000 RPM, so about 63 % loaded). Four motors: 6.42 kgf, **static thrust-to-weight 9.9:1 at 650 g, 9.4:1 at 680 g, 9.2:1 at 700 g**. The requested 8:1-14:1 range is consistent: lighter racing builds and higher-pitch props sit toward the top.
- **Hover [ESTIMATE]:** 680 g needs 1.67 N per motor, about 1058 rad/s (10,100 RPM), 10.6 % of max thrust. That corresponds to about 19 % motor command with the `a = 0.55` thrust curve below and 33 % with a purely quadratic curve, so expect hover at roughly 20-33 % throttle.
- **Torque constant cross-check [ESTIMATE]:** mechanical power `kappa * T * Omega` at full throttle is 665 W for kappa = 0.013 m, 819 W for 0.016 m and 1125 W for 0.022 m, against 1070-1140 W electrical in the snippets. Only **kappa ~= 0.013-0.016 m** leaves a plausible 60-75 % motor+ESC efficiency, so use `kappa = 0.015 m` (`kQ = 2.2e-8 N m s^2/rad^2`) for a 5.1-inch tri-blade. GymFC's 0.0086 looks low; 0.022 is too high for this prop.
- **Recommended command-to-RPM-to-thrust chain [ESTIMATE, assembled from the cited models]:**
  ```
  u_i in [0,1]                          (motor command after mixer, after DShot idle offset)
  f(u)      = (1 - a)*u + a*u^2         a ~= 0.55 for 5-inch (0.3..0.75);  f is steady-state thrust fraction
  Omega_ss  = Omega_max(V_batt) * sqrt(f(u))
  Omega_dot = (Omega_ss - Omega) / tau,   tau = tau_up if Omega_ss > Omega else tau_down
              (discretize exactly: Omega += (1 - exp(-dt/tau)) * (Omega_ss - Omega))
  T_i       = kT * Omega^2 * g_inflow(V_axial, Omega)
  Q_i       = kappa * T_static_equivalent
  Omega_max(V) = Omega_max_full * V_batt / V_full      (RPM is proportional to applied voltage; thrust to V^2)
  ```
- **Motor/ESC time constant for a 5-inch [ESTIMATE]:** verified simulator values span 5-50 ms (AirSim 5 ms, RotorS 12.5 up / 25 down, FlightGoggles 20, Flightmare 50) and the UZH 5-inch value is recalled as 33 ms. Use **tau_up ~= 0.030 s, tau_down ~= 0.040 s (range 0.02-0.06)**. Spin-down is slower without active braking; modern FPV ESCs brake actively, so keep the asymmetry modest. Tiny whoops are slower relative to their size (the brushed Crazyflie value is 72 ms); use 0.03-0.05 s for brushless whoops, 0.035-0.05 s for a ducted 3-inch.
- **Thrust loss with axial inflow [ESTIMATE, standard propeller behaviour: thrust coefficient falls roughly linearly with advance ratio and reaches zero slightly above the geometric pitch speed]:**
  ```
  V_pitch  = pitch * Omega/(2 pi)            (3.6 in = 0.0914 m -> 47 m/s at 31,000 RPM; 4.3 in -> 56 m/s)
  g_inflow = clamp(1 - V_axial / (1.2 * V_pitch), 0, 1.3)     (V_axial = airspeed along +thrust axis; negative when descending)
  ```
  Static induced velocity from momentum theory for a 5.1-inch disc (A = 0.0132 m^2): `v_i = sqrt(T / (2 rho A))` = 7.2 m/s at hover and 22 m/s at full thrust; ideal induced power at full thrust is 347 W against roughly 700-800 W shaft power (figure of merit about 0.45-0.5).
- **Why this matters for feel:** at 40 m/s forward flight with the quad pitched ~80 deg, the term above leaves only about 25-30 % of static thrust. Without it a simulated 9:1 quad accelerates forever; with it, top speed and the "running out of punch" at speed emerge naturally.
- **Betaflight leaves thrust non-linear by default**, so the same stick movement produces more torque at high throttle than at low throttle. TPA (D attenuated to 35 % at full throttle, section 5) exists to compensate. A faithful sim needs both the non-linear motor and TPA.

### Gaps
- MiniQuadTestBench, EngineerX, Chris Rosser and manufacturer (T-Motor, iFlight, EMAX, BrotherHobby) thrust tables could not be opened; only one search-result summary supplied numbers, and its 50 % row lists 23.5 A, which looks like a transcription error. No data was retrieved for the exact 5.1x3.6x3 and 5x4.3x3 props named in the brief.
- No measured spin-up versus spin-down time constants for 2207 motors with BLHeli_32/AM32/Bluejay ESCs were retrieved.
- No thrust-versus-airspeed (wind-tunnel or UIUC database) data for 5-inch FPV props was retrieved; the inflow factor is a first-principles estimate.
- No thrust-stand data for whoop (0702/0802, 31-40 mm props) or cinewhoop (1404-2004, 3-inch) setups was retrieved.

---

## 3. Aerodynamic drag: body drag, rotor drag, angular damping

### Takeaway
Open simulators agree on two terms: a rotor ("H-force") drag that is linear in in-plane airspeed and proportional to rotor speed, and a body (parasitic) drag that is quadratic in airspeed. Mass-normalized linear rotor drag at hover clusters around 0.2-0.3 1/s across three independent code bases; high-speed top-end is set by quadratic body drag together with thrust loss from inflow.

### Cited Findings
- UZH data_driven_mpc simulator, body frame: `a_drag = -aero_drag * v_b^2 * sign(v_b)/m - rotor_drag * v_b/m`, with `rotor_drag = (0.3, 0.3, 0.0)` N s/m and `aero_drag = 0.08` N s^2/m^2 for a 1.0 kg quad. — [data_driven_mpc quad_3d.py](https://github.com/uzh-rpg/data_driven_mpc/blob/main/ros_gp_mpc/src/quad_mpc/quad_3d.py)
- RotorPy aerodynamic wrench: parasitic drag `D = -|v| * diag(c_Dx, c_Dy, c_Dz) * v` at the COM; per-rotor drag `H_i = -Omega_i * diag(k_d, k_d, k_z) * v_local,i` applied at each hub, with `v_local,i = v + omega x r_i`; translational lift `T_i += k_h * (v_x^2 + v_y^2)`; blade-flapping moment `M_flap = -k_flap * Omega_i * (v_local x z)`. Hummingbird values: c_Dx = c_Dy = 0.5e-2, c_Dz = 1e-2 N/(m/s)^2, k_d = 1.19e-4 kg/rad, k_z = 2.32e-4 kg/rad, k_h = 3.39e-3 kg/m, k_flap = 0. — [rotorpy multirotor.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/vehicles/multirotor.py), [hummingbird_params.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/vehicles/hummingbird_params.py)
- RotorS per-rotor drag: `F = -|Omega| * rotor_drag_coefficient * v_perp` (velocity perpendicular to the rotor axis) plus a rolling moment `-|Omega| * rolling_moment_coefficient * v_perp`; Hummingbird 8.06428e-5 and 1e-6. — [RotorS gazebo_motor_model.cpp](https://github.com/ethz-asl/rotors_simulator/blob/master/rotors_gazebo_plugins/src/gazebo_motor_model.cpp), [hummingbird.xacro](https://github.com/ethz-asl/rotors_simulator/blob/master/rotors_description/urdf/hummingbird.xacro)
- gym-pybullet-drones drag: `F_body = -DRAG_COEFF * sum_i(2 pi rpm_i/60) * v_body`, with drag_coeff_xy = 9.1785e-7 and drag_coeff_z = 10.311e-7 (the same values are reused for the racer). — [BaseAviary.py](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/envs/BaseAviary.py), [cf2x.urdf](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/assets/cf2x.urdf)
- AirSim drag: per-face force `-drag_factor * rho * v_n^2` along each face normal with `linear_drag_coefficient = 1.3/4`, `angular_drag_coefficient` equal to the linear one. — [AirSim MultiRotorParams.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/vehicles/multirotor/MultiRotorParams.hpp), [FastPhysicsEngine.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/physics/FastPhysicsEngine.hpp)
- FlightGoggles: `drag_coefficient = 0.1` (commented as N/(m/s)) and `aeromoment_coefficient = 0.003` on each axis for a 1 kg vehicle. — [FlightGoggles drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml), [uav_dynamics_node.cpp](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles_uav_dynamics/src/flightgoggles_uav_dynamics_node.cpp)
- UZH's controller ships the rotor-drag compensation switched off with zero coefficients (`perform_aerodynamics_compensation: false`, `k_drag_x/y/z = 0`, `k_thrust_horz = 0`), i.e. the coefficients are meant to be identified per vehicle. — [rpg_quadrotor_control default.yaml](https://github.com/uzh-rpg/rpg_quadrotor_control/blob/master/control/position_controller/parameters/default.yaml)
- The public Flightmare master has no aerodynamic drag term at all (`kappa` there is the torque/thrust ratio). — [flightmare quadrotor_dynamics.cpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/dynamics/quadrotor_dynamics.cpp)
- One open model lists a 200 km/h maximum speed for an 830 g racer; the Crazyflie is listed at 30 km/h. — [racer.urdf](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/assets/racer.urdf), [cf2x.urdf](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/assets/cf2x.urdf)

### Inferences
- **Mass-normalized linear drag at hover is consistent across sources [ESTIMATE, arithmetic on cited numbers]:** RotorS Hummingbird `4 * 8.06e-5 * 453 rad/s / 0.716 kg = 0.20 1/s`; gym-pybullet Crazyflie `9.18e-7 * 6064 rad/s / 0.027 kg = 0.21 1/s`; data_driven_mpc 0.30 1/s. A 5-inch FPV prop is more heavily loaded and spins about twice as fast at hover, so start at **`d_xy ~= 0.3 1/s` at hover, scaling with the sum of rotor speeds.**
- **Faessler-Franchi-Scaramuzza first-order rotor-drag model [RECALL - unverified; reference: IEEE RA-L 2018, arXiv:1712.02402]:**
  ```
  v_dot = -g*z_W + c*z_B - R * D * R^T * v,      D = diag(d_x, d_y, d_z)   [1/s], constant
  c     = c_cmd + k_h * v_h^2,                   v_h = horizontal (in-plane) body speed
  omega_dot = J^-1 * (tau - omega x J omega - tau_g - A * R^T * v - B * omega)
  ```
  i.e. drag acceleration linear in velocity, expressed in the body frame. Identified values I recall for their ~0.6-0.8 kg quad are `d_x = 0.544, d_y = 0.386, d_z = 0 1/s, k_h = 0.009 1/m`; treat as approximate until checked. The model's key point is that drag is proportional to velocity (not velocity squared) at the 0-10 m/s speeds they flew, and that including it improved trajectory tracking substantially.
- **Agilicious body-drag form [RECALL - unverified; arXiv:2307.06100]:** linear plus cubic in body velocity plus an induced term, with linear coefficients about (0.26, 0.28, 0.42) N s/m for the 752 g Kingfisher, i.e. 0.35-0.56 1/s mass-normalized.
- **Recommended drag model for a 5-inch [ESTIMATE]:**
  ```
  v_air   = R^T * (v - wind)                                  (body frame)
  F_rotor = -k_d * (sum_i Omega_i) * [v_air.x, v_air.y, 0]     k_d ~= 4.8e-5 kg/rad
                                                               (gives 0.3 1/s * m at hover, ~0.9 1/s at full throttle)
  F_body  = -0.5 * rho * [CdA_x*v.x*|v.x|, CdA_y*v.y*|v.y|, CdA_z*v.z*|v.z|]
            CdA_x ~= 0.006 m^2 (nose-on), CdA_y ~= 0.008 m^2 (side-on), CdA_z ~= 0.018 m^2 (plan view, incl. arms and prop discs)
  tau_damp = -k_w * omega,   k_w ~= 2e-3 (hover) .. 5e-3 (full throttle) N m s/rad on roll/pitch, ~1e-3 on yaw
  ```
  For better fidelity apply the rotor drag per rotor at the hub using `v_local,i = v_air + omega x r_i` (the RotorPy/RotorS form); this yields the angular damping and the pitch-up moment in forward flight for free.
- **Top-speed consistency check [ESTIMATE]:** at full throttle the quad pitches ~84 deg (`cos(theta) = m g / T`), so the airflow is almost axial through the discs and the plan-view area faces the wind. Solving `4 * 15.7 N * (1 - V/56.7) = 0.5 * 1.225 * 0.018 * V^2` gives **V ~= 40 m/s ~= 145 km/h**, inside the 120-180 km/h band quoted for 5-inch quads. A 4.3-inch-pitch prop (zero-thrust speed ~68 m/s) or a lower CdA of 0.012 m^2 each raises the solution to about 160 km/h, and both together to about 175 km/h. This is a self-consistency check of the parameter set, not a measurement.
- **Angular damping origin [ESTIMATE]:** a roll rate p changes the axial inflow at each rotor by `+/- p * l_y`; with `dT/dV ~= -T / V0` from the inflow model this gives `k_w ~= sum(l^2 * T/V0)` = 1.8e-3 N m s/rad at hover and 5.4e-3 at full throttle for l = 0.07 m, which matches FlightGoggles' 0.003 order of magnitude. Betaflight's rate P term is equivalent to roughly 0.2-0.3 N m per rad/s at hover (section 5), about 100x larger, so aerodynamic angular damping is only noticeable when disarmed or tumbling after a crash.
- **Linear versus quadratic:** linear rotor drag dominates below roughly 10-15 m/s and gives the "coasting stops quickly" feel at low speed; quadratic body drag dominates at racing speeds. Using only quadratic drag makes low-speed flight feel like ice; using only linear drag makes top speed too high or low-speed drag too strong.

### Gaps
- Faessler et al. (2018) and the Agilicious drag coefficients are recalled, not re-read; the numbers must be verified against arXiv:1712.02402 and arXiv:2307.06100.
- No measured CdA or coast-down data for FPV 5-inch frames, and no sourced top-speed statistics, were retrieved; the 120-180 km/h band is taken from the brief.
- The TU Delft racing-drone identification papers (Ferede et al., "End-to-end Reinforcement Learning for Time-Optimal Quadcopter Flight" and "One Net to Rule Them All", which I recall publishing identified thrust, drag and motor parameters for 3-inch and 5-inch Betaflight racing quads) could not be searched or fetched; they are probably the best single source for measured 5-inch and 3-inch drag and motor parameters.

---

## 4. Secondary effects pilots feel: prop wash, ground effect, battery sag, saturation/airmode, gyroscopics, wind

### Takeaway
Ground effect, battery sag, motor saturation/airmode and Dryden turbulence all have compact, implementable models; prop wash does not. No open simulator examined models prop wash physically, so it has to be approximated as a state-dependent thrust/torque disturbance in the 20-90 Hz band when descending into the rotor wake.

### Cited Findings
- **Ground effect in code:** gym-pybullet-drones adds per-propeller thrust `dT_i = kf * rpm_i^2 * GND_EFF_COEFF * (R / (4 h_i))^2` with `GND_EFF_COEFF = 11.36859`, prop height clipped from below, applied only while roll and pitch are under 90 deg; attributed in the code to the analytical model in Shi et al. 2019. — [BaseAviary.py](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/envs/BaseAviary.py), [cf2x.urdf](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/assets/cf2x.urdf)
- **Downwash on another vehicle below:** `F_z = -alpha * exp(-0.5 * (d_xy/beta)^2)`, `alpha = 2267.18 * (R/(4 dz))^2`, `beta = 0.16*dz - 0.11` (Crazyflie-scale constants). — [BaseAviary.py](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/envs/BaseAviary.py)
- **Dryden turbulence in code:** RotorPy's `DrydenGust(dt = 1/500, avg_wind, sig_wind, altitude)` returns world-frame wind as mean plus filtered noise. Each axis filter is `H(s) = alpha*(1 + b s)/(1 + c s)^2` with `alpha = sigma*sqrt(2L/(pi V))`, `b = 2 sqrt(3) L/V`, `c = 2L/V`, discretized by the bilinear transform and driven by uniform noise in [-1, 1]; an optional extra low-pass with tau = 0.1 s smooths the gusts. — [rotorpy dryden_winds.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/wind/dryden_winds.py), [dryden_utils.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/wind/dryden_utils.py)
- FlightGoggles represents unmodelled aerodynamics as white process noise: force 0.0005 and moment 1.25e-7 (autocorrelation parameters). — [FlightGoggles drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml)
- **Prop wash in Betaflight's own design:** the D-max boost band-passes gyro derivative with a PT2 at `D_MAX_RANGE_HZ = 85`, commented "to peak D around propwash frequencies". — [pid_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid_init.c). The tuning guide states that gyro low-pass filtering is the "biggest drain on phase delay that makes propwash response poor" and that dynamic D is boosted "on sharp moves and propwash". — [Freestyle-Tuning-Principles.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/guides/current/Freestyle-Tuning-Principles.md)
- **Battery thresholds (Betaflight defaults):** max cell 4.30 V, min cell 3.30 V, warning 3.50 V, "full" 4.10 V. — [battery.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/sensors/battery.c), [battery.h @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/sensors/battery.h)
- **Battery sag compensation (off by default, `vbat_sag_compensation = 0`):** `goodness = 1 - clamp((V_full - V_cell)/(V_full - V_warning), 0, 1)`; `motorRangeMax = high - (V_range/V_full) * goodness * comp * (high - low)`. It caps motor output on a fresh pack so full throttle feels the same as on a sagged pack. — [mixer.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer.c), [mixer_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer_init.c), [4-2-Tuning-Notes.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/tuning/4-2-Tuning-Notes.md)
- **Saturation and airmode (legacy mixer, the default `mixer_type`):** `range = max(mix) - min(mix)`; if `range > 1` every mix term is divided by `range`; then `throttle = clamp(throttle, -min(mix), 1 - max(mix))`. With airmode off and throttle below 0.5, the mix is additionally scaled by a factor that goes linearly from 0.5 at zero throttle to 1.0 at half throttle. — [mixer.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer.c)
- **Dynamic idle rationale:** it uses RPM telemetry to keep the slowest motor above a minimum RPM while allowing the PID to send zero drive to a motor; the doc says this permits lower fixed idle settings, "which improves straight line braking and hang time", and improves PID performance at zero throttle. — [Dynamic-Idle.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/guides/current/Dynamic-Idle.md)
- Rotor inertia for gyroscopic/reaction terms: 6.62e-6 kg m^2 (FlightGoggles motor+prop), 4.24e-6 kg m^2 (5.11 g 5-inch prop alone in NF1). — [FlightGoggles drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml), [gymfc nf1 model.sdf](https://github.com/wil3/gymfc/blob/master/examples/gymfc_nf/twins/nf1/model.sdf)

### Inferences
- **Cheeseman-Bennett ground effect [RECALL - high confidence, not re-read; reference: Cheeseman & Bennett, ARC R&M 3021, 1955]:**
  ```
  T_IGE / T_OGE = 1 / (1 - (R / (4 z))^2)       z = rotor height above ground, R = rotor radius
  ```
  It gives +1.6 % at z = 2R, +6.7 % at z = R, +33 % at z = 0.5R, and is singular at z = R/4, so clamp z >= 0.5R (cap the gain at about 1.3-1.5). For a 5-inch prop (R = 0.065 m) the effect is confined to the last ~15 cm; multirotor studies report a somewhat stronger and taller effect than the single-rotor formula because the four wakes interact, which is why gym-pybullet-drones multiplies the `(R/4z)^2` term by an empirical 11.4. Practical recipe: `T *= 1 + k_ge * (R/(4 z))^2` with `k_ge` between 1 (Cheeseman-Bennett) and ~3, clamped, and fade it out with tilt (`cos` of tilt angle).
- **Prop wash [ESTIMATE - no published real-time model found]:** physically it is the rotor re-ingesting its own wake (incipient vortex-ring state) when descent speed along the thrust axis approaches the induced velocity, producing unsteady thrust that the PID loop cannot fully reject because of filter and motor delay. A workable sim recipe:
  ```
  v_i   = sqrt(T_i / (2 rho A))                    induced velocity per rotor (7 m/s hover .. 22 m/s full for 5-inch)
  s_i   = clamp((-V_axial,i / v_i - 0.3) / 0.7, 0, 1) * (1 - clamp(V_inplane / (2 v_i), 0, 1))
          (V_axial < 0 means descending through own wake; forward speed washes the wake away)
  T_i  *= 1 + s_i * (A_pw * n_i(t) - L_pw)          n_i = band-limited noise, 20-90 Hz, independent per rotor
          A_pw ~= 0.10-0.25 (rms thrust fluctuation), L_pw ~= 0.05-0.15 (mean thrust loss)
  ```
  Independent per-rotor noise creates the characteristic roll/pitch wobble; the mean loss creates the "falling through" feel when catching a dive. Because the simulated Betaflight loop has realistic motor lag and D-term filtering, the residual visible oscillation then depends on the tune, as in reality. The 20-90 Hz band is anchored on Betaflight's own 85 Hz "propwash" band-pass constant; the amplitudes are tuning values to be set by pilot feel.
- **Battery model [ESTIMATE; LiPo figures RECALL - unverified]:**
  ```
  V_batt = N * OCV(SoC) - I_total * R_pack              (optionally add one RC pair, tau ~ 5-20 s, for sag recovery)
  R_pack = N * R_cell + R_wiring
  I_total = sum_i (Q_i * Omega_i) / (eta * V_batt) + I_avionics       (eta ~ 0.7-0.75; ~1 A avionics/VTX)
  SoC_dot = -I_total / C
  OCV per cell (approx.): 4.20 V @100 %, 4.00 @80 %, 3.85 @60 %, 3.75 @40 %, 3.70 @20 %, 3.50 @5 %, 3.30 @0 %
  ```
  Recalled typical values: a healthy 6S 1300 mAh 100C-class racing pack has about 3-5 mOhm per cell warm (8 mOhm or more when cold or worn) plus 5-10 mOhm of leads and connector, so `R_pack ~= 26-38 mOhm`. At 100 A that is 2.6-3.8 V of sag (25.2 V to roughly 21.5-22.5 V), and at the ~160-180 A static peak (4 x 40-45 A, from the cited motor snippet) 4-6 V. Since `Omega_max` scales with voltage and thrust with its square, a 15 % sag costs about 28 % of peak thrust, which is the "punch fades through the pack" feel.
- **Flight time check [ESTIMATE]:** using 80 % of 1.3 Ah, a 3.5 min flight is an 18 A average and a 5 min flight 12.5 A, consistent with the 3-5 min quoted in the brief; hard racing at 30-40 A average drains the same pack in about 1.5-2 min.
- **Saturation behaviour to reproduce:** because the legacy mixer scales the whole mix when it exceeds the available range and then moves throttle to fit, (a) full-throttle flight loses authority symmetrically instead of clipping one axis, and (b) with airmode on, a zero-throttle flip still gets full PID authority because throttle is raised to make room. With airmode off the quad is limp at zero throttle. Implement exactly the three lines of the cited mixer logic.
- **Dryden parameters [RECALL - high confidence; reference MIL-F-8785C / MIL-HDBK-1797, low-altitude model]:** with h in feet and W20 the wind speed at 20 ft, `L_w = h`, `L_u = L_v = h / (0.177 + 0.000823 h)^1.2`, `sigma_w = 0.1 * W20`, `sigma_u = sigma_v = sigma_w / (0.177 + 0.000823 h)^0.4`; "light" turbulence W20 = 15 kt, "moderate" 30 kt. The continuous filters are `H_u = sigma_u sqrt(2 L_u/(pi V)) / (1 + (L_u/V) s)` and `H_v,w = sigma sqrt(L/(pi V)) (1 + sqrt(3)(L/V) s)/(1 + (L/V) s)^2`, which is the structure RotorPy implements. For a game, a simpler option that feels equivalent is a mean wind vector plus three Ornstein-Uhlenbeck processes (sigma 0.5-2 m/s, correlation time 1-3 s), fed into `v_air = v - wind` so that drag, rotor drag and inflow all respond.
- **Gyroscopic precession** is negligible for feel (section 1); the rotor acceleration reaction torque on yaw is not.

### Gaps
- Cheeseman & Bennett (1955) and the multirotor ground-effect literature were not re-read; the formula is recalled and the 5-inch-specific strength is uncertain.
- No published or disclosed real-time prop-wash model was found in any source reachable this session; the model above is my own construction and its amplitudes are unvalidated.
- LiPo internal-resistance figures, the OCV-SoC table and typical 6S 1300 mAh pack mass are recalled, not sourced; Oscar Liang and manufacturer pages were unreachable.
- The Dryden length-scale and intensity formulas are recalled from the MIL specification; only the filter structure was verified (RotorPy code).

---

## 5. Betaflight rate controller: rate curves, PID structure, defaults, mixer/airmode, throttle, Angle/Horizon, and a 500-1000 Hz implementation

### Takeaway
All rate-curve formulas, PID scale factors, defaults and mixer logic below were read from Betaflight source at release tags. Rates and PID defaults are unchanged from 4.3 to 2026.12 (Actual rates 70/670/0; P/I/D/F 45/80/30-40/120 roll, 47/84/34-46/125 pitch, 45/80/0/120 yaw); the notable changes are Angle/Horizon (rewritten in 4.5), the throttle curve (hover point added in 2025.12), and thrust linearization and D-max defaults (2026.6). Betaflight's gains are defined in continuous-time units, so the same numbers work unchanged at a 1 kHz sim step.

### Cited Findings

**Version status**
- Betaflight moved to calendar versioning `YYYY.M.PATCH` with 2025.12 (the release after 4.5; Oscar Liang labels it "2025.12 (4.6)"), on a six-month cadence. — [2025.12 release notes](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/release/Betaflight-2025-12-Release-Notes.md), [oscarliang.com Betaflight 4.6](https://oscarliang.com/betaflight-4-6/) (search snippet)
- As of this research (6 Dec 2026): tags 2025.12.5, 2026.6.2 and 2026.12.1 exist in the firmware repository, 2026.12 release notes are published, and `master` identifies itself as 2027.6 (development). — [version.h @master](https://github.com/betaflight/betaflight/blob/master/src/main/build/version.h), [version.h @2026.12.1](https://github.com/betaflight/betaflight/blob/2026.12.1/src/main/build/version.h), [2026.12 release notes](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/release/Betaflight-2026-12-Release-Notes.md)
- The quad-relevant PID profile defaults at 2026.12.1 are identical to 2026.6.1 (the diff shows only removed integrated-yaw fields and new fixed-wing fields). — [pid.c @2026.12.1](https://github.com/betaflight/betaflight/blob/2026.12.1/src/main/flight/pid.c), [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c)

**Rate curves** (x = stick deflection in [-1, 1] after deadband, `|x|` its magnitude; output in deg/s; the three stored parameters per axis are `rc_rate`, `rate`, `expo`). — [rc.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/rc.c)
- *Actual* (default since 4.3):
  ```
  center = rc_rate * 10                  (deg/s per unit stick at centre)
  max    = rate * 10                     (deg/s at full stick)
  e      = expo / 100
  rate(x) = x*center + max(0, max - center) * |x| * ( x^5 * e + x * (1 - e) )
  ```
- *Betaflight* (legacy default before 4.3):
  ```
  e = expo/100;   x' = x*|x|^3*e + x*(1 - e)
  rcRate = rc_rate/100;   if rcRate > 2.0: rcRate += 14.54*(rcRate - 2.0)
  rate(x) = 200 * rcRate * x' * 1/clamp(1 - |x| * (super_rate/100), 0.01, 1.0)      (super-rate factor only if super_rate > 0)
  ```
- *KISS*:
  ```
  rate(x) = clamp( 2000 * [1/clamp(1 - |x|*rate/100, 0.01, 1)] * (x^3*c + x*(1 - c)) * rc_rate/1000 , +/-1998 ),   c = expo/100
  ```
- *Quick*:
  ```
  rcRate = rc_rate * 2 (deg/s);  maxDPS = max(rate*10, rcRate);  sf = (maxDPS/rcRate - 1)/(maxDPS/rcRate);  e = expo/100
  default:  curve = |x|^3*e + |x|*(1 - e);   rate(x) = clamp( x * rcRate / clamp(1 - curve*sf, 0.01, 1), +/-1998 )
  (if quick_rates_rc_expo: curve = x^3*e + x*(1-e); rate = clamp(curve * rcRate / clamp(1 - |x|*sf, 0.01, 1), +/-1998))
  ```
- *RaceFlight*: `x' = (1 + 0.01*expo*(x^2 - 1))*x;  rate(x) = 10*rc_rate*x' * (1 + |x|*rate*0.01)`.
- Setpoints are limited to +/-1998 deg/s (`SETPOINT_RATE_LIMIT`) and by the per-axis `rate_limit` (default 1998). — [rc.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/rc.c)
- **Default rates, identical in 4.3.2, 4.4.3, 4.5.2, 2025.12.1, 2026.6.1 and 2026.12.1:** `rates_type = ACTUAL`, `rc_rate = 7`, `rate = 67`, `expo = 0` on roll, pitch and yaw, i.e. centre sensitivity 70 deg/s, max 670 deg/s, no expo; `thr_mid = 50`, `thr_expo = 0`, throttle limit OFF at 100 %. — [controlrate_profile.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/controlrate_profile.c), [controlrate_profile.c @4.3.2](https://github.com/betaflight/betaflight/blob/4.3.2/src/main/fc/controlrate_profile.c)
- Parameter ceilings (rc_rate, rate, expo): Betaflight 255/100/100, RaceFlight 200/255/100, KISS 255/99/100, Actual 200/200/100, Quick 255/200/100. — [controlrate_profile.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/controlrate_profile.c)
- Official guidance on what pilots use: racers "a more linear curve with a maximum turn rate of around 550-650 deg/s"; freestyle "a soft center region with high maximum turn rates (850-1200 deg/s)"; Actual rates became the default in 4.3, with the same full-stick roll rate as the previous default. — [Rate-Calculator.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/guides/current/Rate-Calculator.md), [4-3-Tuning-Notes.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/tuning/4-3-Tuning-Notes.md)
- Camera-angle stick mixing (`fpv_cam_angle_degrees`, default 0 = off): `roll' = roll*cos(a) - yaw*sin(a)`, `yaw' = yaw*cos(a) + roll*sin(a)` applied to the rate setpoints. — [rc.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/rc.c), [pg/rx.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/pg/rx.c)

**PID loop** — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [pid.h @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.h), [pid_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid_init.c)
- Gain scaling (unchanged 4.3 to 2026.12): `Kp = 0.032029 * P`, `Ki = 0.244381 * I`, `Kd = 0.000529 * D`, `Kf = 0.013754 * F/100`. Inputs are deg/s; the sum is in units where 1000 equals the full motor range (`PID_MIXER_SCALING = 1000`).
- Default gains {P, I, D, F}: roll {45, 80, 30, 120}, pitch {47, 84, 34, 125}, yaw {45, 80, 0, 120}, with `d_max` {40, 46, 0} (2025.12 onward). In 4.3-4.5 the same numbers are stored as D {40, 46, 0} with `d_min` {30, 34, 0}. — [pid.h @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.h), [pid.h @4.5.2](https://github.com/betaflight/betaflight/blob/4.5.2/src/main/flight/pid.h)
- Per-axis computation each loop (dT = PID period, f = 1/dT):
  ```
  error = setpoint - gyro
  P     = Kp * error * tpaP                       (tpaP = 1 in the default TPA mode "D"); yaw P is low-passed, PT1 at 100 Hz
  I    += (Ki + agBoost) * dT * itermError         clamp to +/-itermLimit
  D     = -Kd * (gyroD - gyroD_prev) * f * dMaxMultiplier * tpaFactor      (derivative of filtered GYRO, not of error)
  F     = Kf * feedforward                         (feedforward = filtered d(setpoint)/dt in deg/s^2, see below)
  sum   = P + I + D + F
  ```
- Limits: `pidsum_limit = 500` (roll/pitch), `pidsum_limit_yaw = 400`; I-term limit = `iterm_windup (80 %) * pidsum_limit` = 400 on roll/pitch and 320 on yaw (2025.12 onward). In 4.3-4.5 the I limit is a fixed 400 and `iterm_windup = 85` instead scales I accumulation by `clamp((1 - motorMixRange)/(1 - 0.85), 0, 1)`. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [pid.c @4.5.2](https://github.com/betaflight/betaflight/blob/4.5.2/src/main/flight/pid.c)
- D-term filtering defaults: low-pass 1 is a PT1 with dynamic cutoff 75-150 Hz (rising with throttle, expo 5), low-pass 2 is a static PT1 at 150 Hz; no D notch. — [pid.h @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.h), [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c)
- Filter discretization: PT1 gain `k = w/(w + 1)` with `w = 2 pi f_cut dT`; update `y += k*(x - y)`. PT2/PT3 are cascades of PT1 with a cutoff correction factor. — [filter.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/common/filter.c)
- I-term relax (default mode RP, type SETPOINT, cutoff 15 Hz): `hpf = |setpoint - PT1_15Hz(setpoint)|`; `itermError = error * max(0, 1 - hpf/40)` on roll and pitch (threshold 40 deg/s, multiplied by 0.2 in Angle mode). Docs: typical cutoff 10-15 for freestyle, 20-30 for racing. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [I-Term-Relax-Explained.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/guides/current/I-Term-Relax-Explained.md)
- Anti-gravity (default gain 80, cutoff 5 Hz, P gain 100): `tD = PT2_5Hz( |d throttle/dt| * (1 - thr)^2 * [0.5*(1 - thr) if throttle rising] )`; `AG = tD * 80`; I gain boost `agBoost = AG * 0.34` (roll/pitch only); P is multiplied by `1 + (AG / max(|setpoint|/50, 1)) * 0.0034`. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [pid.h @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.h)
- TPA (default mode D, rate 65, breakpoint 1350): `tpaFactor = 1 - (0.65/(1 - 0.35)) * max(throttle - 0.35, 0)`, i.e. D falls linearly from 100 % at 35 % throttle to 35 % at full throttle; P is untouched unless mode PD. Low-throttle TPA (4.5 onward; rate 20, breakpoint 1050): below 5 % throttle `tpaFactor = 1 - 4*(0.05 - throttle)` (0.8 at zero), active only until throttle first exceeds the breakpoint unless `tpa_low_always`. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [pid_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid_init.c)
- D-max: `dMaxPercent = d_max/D` (40/30 = 1.33 roll); `boost = max(|PT2_85Hz(gyro delta)| * gyroGain, |feedforward| * setpointGain)`; `mult = min(PT2_35Hz(1 + (dMaxPercent - 1)*boost), dMaxPercent)`. Defaults `d_max_gain = 37, d_max_advance = 20` through 2025.12; `d_max_gain = 0, d_max_advance = 35` in the 2026.6.1 and 2026.12.1 code, so only fast stick movements raise D by default. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [pid.c @2025.12.1](https://github.com/betaflight/betaflight/blob/2025.12.1/src/main/flight/pid.c)
- Feedforward (computed once per RC frame): `speed = d(setpoint)/dt` at the RC rate, PT1-smoothed; `boost = d(speed)/dt * 0.001 * feedforward_boost (15)`; roll/pitch `ff = (speed + boost) * jitterAttenuator`, with `jitterAttenuator = min(1, (mean |delta rcCommand| over 2 frames + 1)/(1 + feedforward_jitter_factor (7)))`; limited when moving toward max rate to `(maxRate - |setpoint|) * feedforward_max_rate_limit (90)`. Yaw has no boost but adds a "yaw hold" high-pass term (gain 15, 100 ms). Defaults: averaging OFF and smooth factor 25 in 4.3-4.5; 2-point averaging and smooth factor 65 from 2025.12; `feedforward_transition = 0`. — [rc.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/rc.c), [pid.c @4.5.2](https://github.com/betaflight/betaflight/blob/4.5.2/src/main/flight/pid.c)
- RC smoothing (on by default, auto): setpoint PT3 cutoff `= max(min, rxRateHz * 1.5/(1 + 30/10))` = 0.375 x link rate (56 Hz for a 150 Hz link, 94 Hz for 250 Hz, 187 Hz for 500 Hz). — [rc.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/rc.c), [pg/rx.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/pg/rx.c)
- Loop rate: `pid_process_denom` defaults to 1 (PID at the gyro rate). The 4.3 notes say F4 processors should run a 4 kHz PID loop, F411 is blocked from 8 kHz, and 8 kHz loops have no aliasing concerns. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [4-3-Tuning-Notes.md](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/tuning/4-3-Tuning-Notes.md)
- PID is zeroed when stabilisation is disabled or on gyro overflow; `pidAtMinThrottle` defaults ON; iterm rotation defaults off; `throttle_boost = 5` with a 15 Hz cutoff, scaled by 0.1 in code (`throttle += 0.5 * (throttle - PT1_15Hz(throttle))`, clamped 0..1). — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [mixer.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer.c)

**Mixer and motor output** — [mixer.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer.c)
- Order of operations: clamp PID sums to +/-500 (yaw +/-400) and divide by 1000; apply throttle limit; update anti-gravity and TPA from throttle; throttle boost; thrust-linearization throttle compensation; `mix_i = roll*m_i.roll + pitch*m_i.pitch + yaw*m_i.yaw`; airmode/saturation adjustment (section 4); `out_i = motorOutputMin + range * thrustLin(mix_i + throttle * m_i.throttle)`; clamp to the motor range.
- Throttle limit: OFF by default; `SCALE` multiplies throttle by the percentage; `CLIP` caps it. `motor_output_limit` default 100 %.
- Motor range bottom is the DShot idle (5.5 % default) unless dynamic idle is active. — [pg/motor.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/pg/motor.c)

**Throttle curve**
- 4.5 and earlier: 12-point lookup, for i = 0..11: `tmp = 10*i - mid; y = (tmp > 0 ? 100 - mid : mid); v = 10*mid + tmp*(100 - expo + expo*tmp^2/y^2)/10`, mapped to 1000-2000 and linearly interpolated; linear when `thr_expo = 0`. — [rc.c @4.5.2](https://github.com/betaflight/betaflight/blob/4.5.2/src/main/fc/rc.c)
- 2025.12 onward: adds `thr_hover` (default 50). Two quadratic Bezier segments through the hover point (thr_mid, thr_hover): control points `(mid/2, hover/2*(1 + expo))` and `((1 + mid)/2, 1 + (hover - 1)/2*(1 + expo))`; expo = 0 is piecewise-linear through the hover point, expo = 1 flattens the curve at hover. — [rc.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/rc.c), [controlrate_profile.c @2025.12.1](https://github.com/betaflight/betaflight/blob/2025.12.1/src/main/fc/controlrate_profile.c)

**Angle and Horizon modes**
- 4.5 onward: `PID_LEVEL = {P 50, I 75, D 75, F 50}`, `angle_limit = 60` deg, `horizon_limit_degrees = 135`, `horizon_delay_ms = 500`, `angle_earth_ref = 100`. The stick goes through the pilot's *acro rate curve*, normalized by max rate:
  ```
  angleTarget = clamp(angle_limit * rateSetpoint / maxRate, +/-angle_limit)
  angleRate   = (angleTarget - currentAngle) * (levelP/10 = 5.0 1/s) + angleFeedforward        then PT3 at 50 Hz
  earth-ref:   angleRate += yawSetpoint * sin(angleTarget of the other axis) * earthRef        (negative sign on roll)
               yawSetpoint *= cos(earthRef * max(|angleTarget roll|, |angleTarget pitch|))
  Angle mode:  setpoint = angleRate     (then the normal rate PID runs)
  ```
  — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [pid_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid_init.c), [4.5 release notes](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/release/Betaflight-4-5-Release-Notes.md)
- Horizon (4.5 onward): 
  ```
  s = max((135 - inclination)/135, 0) * max((0.75 - maxStick)/0.75, 0) * min(levelI/100, 1) (= 0.75)
      (inclination = max(|roll|, |pitch|) in deg; increases in s are slowed by a 500 ms PT1)
  setpoint = acroRate*(1 - s) + angleRate*s
  ```
  so levelling is strongest (75 %) with sticks centred and the quad flat, and vanishes beyond 75 % stick or 135 deg inclination, which allows flips. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c)
- 4.3/4.4: `PID_LEVEL = {50, 50, 75}`, `levelAngleLimit = 55` deg; angle target is linear in stick (`55 deg * deflection`) and `setpoint = errorAngle * 5.0`; no feedforward or earth referencing. — [pid.c @4.3.2](https://github.com/betaflight/betaflight/blob/4.3.2/src/main/flight/pid.c)
- Acro trainer (optional): angle limit 20 deg, gain 75, lookahead 50 ms. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c)

### Inferences
- **Default curve values (computed from the cited formulas):** Actual 70/670/0 gives 13, 55, 185, 390, 670 deg/s at 10/25/50/75/100 % stick, i.e. `rate = 70x + 600 x|x|`. The pre-4.3 Betaflight default (rc_rate 1.0, super-rate 0.70, expo 0) gives 21.5, 61, 154, 316, 667 deg/s. Same maximum, but Actual is softer at centre and stronger mid-stick, as the 4.3 notes say.
- **Physical meaning of the default P gain [ESTIMATE]:** `Kp = 0.032029 * 45 = 1.44` PID units per deg/s, so a 100 deg/s roll error commands +/-14.4 % of motor range differentially. Other defaults: `Ki = 19.55 1/s`, `Kd = 0.0159 s` (0.0212 at D-max), `Kf = 0.0165 s`. Around hover that P gain is roughly 0.2-0.3 N m per rad/s on a 5-inch (4 motors x 0.078 m x ~10 N per unit command x 0.083 per rad/s). With J ~= 1.4-1.9e-3 and a 30 ms motor lag the open-loop crossover lands near 10-15 Hz with little phase margin, which is why the D term is needed and why the motor time constant is the most feel-critical parameter.
- **Simplified but faithful controller at a 500-1000 Hz fixed step [ESTIMATE of what can be dropped]:**
  ```
  every physics tick (dt = 1 ms preferred; 2 ms acceptable):
   1. sticks -> x in [-1,1], throttle in [0,1] (throttle curve); sample sticks at the input/frame rate
   2. raw[axis] = rateCurve(x)                      (Actual by default; expose all five types)
   3. sp[axis]  = PT3(raw, fc = 0.375 * inputRateHz)   (essential: removes 60-250 Hz input stair-steps before F and D-max)
   4. ff        = PT1(d sp/dt)                       (optionally * jitter attenuator; clamp near max rate)
   5. gyro      = true body rate in deg/s (+ optional noise), through one PT1 at ~250 Hz to stand in for gyro filtering
   6. if Angle/Horizon: replace or blend sp[roll,pitch] as in the formulas above
   7. err = sp - gyro
      P = Kp*err                                    (yaw: PT1 100 Hz)
      I = clamp(I + Ki*dt*err*max(0, 1 - |sp - PT1_15Hz(sp)|/40), +/-400)   (yaw: no relax, +/-320)
      D = -Kd * d/dt[ PT1_150Hz(PT1_100Hz(gyro)) ] * tpaFactor(throttle)
      F = Kf*ff
   8. u = clamp(P+I+D+F, +/-500 (yaw +/-400)) / 1000
   9. mix, airmode/saturation scaling, add throttle, clamp 0..1, map to [idle 5.5 %, 100 %]
  10. motor model (section 2) -> thrust and torque -> rigid body
  ```
  Because `Ki*dT` and `Kd/dT` are explicit in Betaflight, the stock gain numbers carry over unchanged at any loop rate. What a 1 kHz sim cannot reproduce is 8 kHz-loop phase margin: the extra 0.5-1 ms of loop delay is small next to the ~30 ms motor lag, so default gains remain stable; if oscillation appears at 500 Hz, lower D low-pass cutoffs slightly rather than changing gains. Safe to omit: RPM/dynamic notch filters (no motor noise in sim), D-max, feedforward boost and jitter logic, yaw hold, dynamic idle, launch control. Keep: I-term relax (otherwise bounce-back after flips), TPA (otherwise high-throttle oscillation with a quadratic thrust curve), anti-gravity (or accept nose dip on throttle punches), airmode, pidsum limits.
- **Beginner assist:** use the 4.5+ Angle formulation so that the stick feel carries over to Acro (the target angle follows the same rate curve), with `angle_limit` 60 deg default (lower, e.g. 30-45 deg, for first flights) and level strength 50 (5 deg/s of correction per degree of error). Horizon mode and the acro trainer (20 deg limit) are natural intermediate curriculum steps.
- **Yaw sign trap:** Betaflight negates the yaw PID before mixing and (as I recall) also negates the yaw stick; a sim should simply define its own consistent yaw sign rather than copy both negations.

### Gaps
- Gyro-path filter defaults (gyro low-pass 1/2 cutoffs, dynamic notch, RPM filter harmonics) were not read this session. I recall gyro LPF1 dynamic 250-500 Hz and LPF2 500 Hz with RPM filtering on three harmonics, but that is unverified.
- The 2026.6 release notes say `d_max_advance` "now defaults to 0", while the code at tags 2026.6.1 and 2026.12.1 has `d_max_gain = 0` and `d_max_advance = 35`; the notes appear to have the two names swapped. Not resolved.
- Stick deadband defaults, `small_angle` (arming tilt limit, recalled as 25 deg) and yaw-spin-recovery thresholds were not verified.
- The firmware tag `2026.12.0` returned 404 while `2026.12.1` exists; I did not establish the release date of the first 2026.12 build.
- The feedforward smoothing time constants derived from `feedforward_smooth_factor` were not traced through to numeric cutoffs.

---

## 6. How published simulators implement this

### Takeaway
Open simulators split into two families: learning/research sims with minimal aerodynamics (Flightmare, gym-pybullet-drones, AirSim) and higher-fidelity models that add rotor drag, inflow and motor dynamics (RotorS, RotorPy, FlightGoggles, and by recollection Agilicious/NeuroBEM/Swift). None of the open ones models prop wash or battery sag; fixed steps of 1-4 ms with RK4 or simple Euler are typical. Nothing verifiable was obtained about VelociDrone or Liftoff internals.

### Cited Findings

| Simulator | Integrator / step | Motor model | Thrust / torque | Drag and other aero | Controller / notes |
|---|---|---|---|---|---|
| **Flightmare** (UZH) | RK4, sub-stepped with max step 2.5 ms inside each control interval (`sim_dt` 0.02 s in the example env) | first-order, exact discretization, tau 0.05 s in code (1e-4 s in YAML) | quadratic polynomial in motor speed; torque = kappa x thrust, kappa 0.016 m | none in public master | body-rate P controller `tau = J*diag(16.6,16.6,5.0)*(w_cmd - w) + w x Jw`, allocation-matrix inverse; world-box bounds only |
| **gym-pybullet-drones** | PyBullet at 240 Hz default, or explicit Euler in "DYN" mode | none (RPM applied directly) | `kf*rpm^2`, `km*rpm^2` | optional linear drag proportional to sum of rotor speeds, per-prop ground effect, inter-drone downwash | physics modes PYB, DYN, PYB_GND, PYB_DRAG, PYB_DW, PYB_GND_DRAG_DW |
| **AirSim** | own "FastPhysicsEngine": half-step-velocity (Verlet-style) update | first-order filter on control signal, tc 0.005 s | thrust and torque linear in filtered control; max from `C_T rho n^2 D^4` | per-face quadratic drag (coefficient 1.3/4), angular drag, wind vector | impulse collision response, restitution 0.55, friction 0.5 |
| **RotorS** (ETH, Gazebo) | Gazebo physics | first-order with separate up/down constants (0.0125 / 0.025 s) | `c_T w^2`; torque = thrust x moment constant | rotor drag `-abs(w)*k*v_perp`, rolling moment | motor plugin reused by PX4 SITL and GymFC |
| **FlightGoggles** (MIT) | explicit Euler by default, RK4 optional, 960 Hz | first-order, 0.02 s; rotor inertia 6.62e-6 | `1.91e-6 w^2`, `2.6e-7 w^2` | drag coefficient 0.1, aero moment 0.003, force/moment process noise | rate/thrust PID (P 9, I 3, D 0.3); collision resets state and disarms; 60 Hz camera |
| **RotorPy** (UPenn) | SciPy `solve_ivp` RK45 per step | first-order `tau_m` | `k_eta w^2`, `k_m w^2` | quadratic parasitic drag, rotor drag proportional to w, induced-inflow `k_z`, translational lift `k_h`, blade flapping, Dryden wind | several control abstractions |
| **Betaflight SITL** | none (firmware only) | n/a | n/a | n/a | real Betaflight compiled for PC; exchanges UDP packets with an external physics engine |

- Sources for the table: [flightmare quadrotor.cpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/objects/quadrotor.cpp), [quadrotor.hpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/include/flightlib/objects/quadrotor.hpp), [quadrotor_env.yaml](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/configs/quadrotor_env.yaml); [gym-pybullet-drones BaseAviary.py](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/envs/BaseAviary.py); [AirSim FastPhysicsEngine.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/physics/FastPhysicsEngine.hpp), [RotorActuator.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/vehicles/multirotor/RotorActuator.hpp), [MultiRotorParams.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/vehicles/multirotor/MultiRotorParams.hpp); [RotorS gazebo_motor_model.cpp](https://github.com/ethz-asl/rotors_simulator/blob/master/rotors_gazebo_plugins/src/gazebo_motor_model.cpp); [FlightGoggles uav_dynamics_node.cpp](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles_uav_dynamics/src/flightgoggles_uav_dynamics_node.cpp), [uav_dynamics_node.hpp](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles_uav_dynamics/src/flightgoggles_uav_dynamics_node.hpp), [drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml); [rotorpy multirotor.py](https://github.com/spencerfolk/rotorpy/blob/main/rotorpy/vehicles/multirotor.py).
- Betaflight SITL interface: the firmware receives an `fdm_packet` (timestamp, IMU angular velocity in rad/s, body linear acceleration in m/s^2, orientation quaternion w,x,y,z, velocity, position, pressure) on UDP 9003 and RC on 9004, and sends `servo_packet` with `motor_speed[4]` normalized to [0, 1] on UDP 9002 (raw PWM on 9001). — [sitl.c @master](https://github.com/betaflight/betaflight/blob/master/src/platform/SIMULATOR/sitl.c), [SITL target.h @master](https://github.com/betaflight/betaflight/blob/master/src/platform/SIMULATOR/target/SITL/target.h)
- The SITL documentation describes pairing it with Gazebo or with RealFlight 9 via a bridge, and since 2025.12 configuring it through the online configurator over a websocket proxy. — [SITL.md](https://github.com/betaflight/betaflight.com/blob/master/docs/development/SITL.md)
- GymFC pairs a Gazebo digital twin of a real 5-inch racing quad (NF1) with flight-controller firmware in the loop, including an ESC transfer-function polynomial in its motor plugin. — [gymfc nf1 model.sdf](https://github.com/wil3/gymfc/blob/master/examples/gymfc_nf/twins/nf1/model.sdf)
- KwadSim is an open project that hosts a Betaflight process inside a quadcopter simulator so the firmware can be restarted without restarting the sim. — [KwadSimServer README](https://github.com/timower/KwadSimServer)

### Inferences
- **Agilicious simulator [RECALL - unverified; arXiv:2307.06100]:** modular pipeline of rigid body + first-order motor (tau about 0.033 s) + selectable propeller model (quadratic fit or blade-element-momentum) + body drag + optional NeuroBEM residual network, selectable Euler / symplectic Euler / RK4 integration at about 1 kHz, and a simulated low-level controller that includes a Betaflight-like rate loop.
- **NeuroBEM [RECALL - unverified; Bauersfeld et al., RSS 2021, arXiv:2106.08015]:** blade-element-momentum rotor model plus a small neural network for residual forces and torques, trained on motion-capture flights up to about 18 m/s and 47 m/s^2; reported roughly halving force/torque prediction error versus quadratic and rotor-drag baselines at high speed. Implication: beyond about 10-15 m/s a pure `kT w^2` model with linear drag has large errors, which is the regime FPV racing lives in; a real-time game cannot run BEM per blade cheaply but can borrow its effects through the inflow and rotor-drag terms in sections 2 and 3.
- **Swift (Kaufmann et al., Nature 2023, doi:10.1038/s41586-023-06419-4) [RECALL - unverified]:** simulator state includes rotor speeds; propeller forces from a BEM-derived thrust/torque model, body aerodynamics as a low-order polynomial in body velocity and mean squared rotor speed, first-order motors, and a model of the Betaflight rate controller, all then corrected with data-driven residuals identified from about a minute of real flight (Gaussian processes for perception residuals, k-nearest-neighbour regression for dynamics residuals). The policy outputs collective thrust and body rates at 100 Hz. I recall the vehicle as 870 g with about 35 N static thrust (thrust-to-weight about 4) and race speeds around 100 km/h.
- **What a pilot-training sim should take from this:** (1) 1 kHz fixed step with RK4 or semi-implicit Euler is enough (Flightmare uses RK4 at up to 2.5 ms; FlightGoggles explicit Euler at 960 Hz); (2) every higher-fidelity sim includes motor lag, rotor drag and some inflow term; (3) the research sims that achieved sim-to-real transfer ran a model of the real rate controller in the loop, which supports embedding a Betaflight-faithful controller rather than an idealized one; (4) the features pilots notice most that open sims omit are prop wash, battery sag and airmode/saturation behaviour.
- **Integrator choice [ESTIMATE]:** at 1 kHz and a 2000 deg/s roll (35 rad/s) the attitude advances 0.035 rad per step, so semi-implicit (symplectic) Euler with an exponential-map quaternion update is accurate enough and cheaper than RK4; use exact exponential discretization for the motor lag and the PT filters so they stay stable at any step.

### Gaps
- **VelociDrone and Liftoff: no verifiable information obtained.** Their sites and forums were unreachable and the search budget was exhausted. From memory only (low confidence, do not cite): both expose Betaflight-style rates and PID settings, VelociDrone is generally regarded by racing pilots as the closest to real flight, and neither has published its physics model.
- Agilicious, NeuroBEM and Swift details above are recalled; integrator step and the exact polynomial/BEM forms in the Swift simulator should be checked against the papers.
- Gazebo/ODE step size used by RotorS and AirSim's physics period were not verified.
- Other commercial FPV sims (DRL Simulator, Uncrashed, TRYP FPV, FPV SkyDive) were not researched.

---

## 7. Collision and crash modelling for real-time sims

### Takeaway
Open drone sims treat collisions crudely: a sphere/cylinder proxy and either an impulse response with restitution and friction (AirSim) or a reset and disarm (FlightGoggles). Betaflight itself supplies the rule set a trainer should mirror after a crash: optional crash detection thresholds, runaway-takeoff disarm, impact disarm, arming blocks, and "turtle" (crash-flip) mode.

### Cited Findings
- AirSim collision response: impulse along the contact normal `j = -(1 + e) * v_n / (1/m + ...)` with restitution e = 0.55, then Coulomb friction mu = 0.5 on the tangential component (method credited to Gaffer on Games); for ground contact while landing, restitution is forced to 0 and friction to 1, and a "ground lock" zeroes residual angular velocity. — [AirSim FastPhysicsEngine.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/physics/FastPhysicsEngine.hpp), [MultiRotorParams.hpp](https://github.com/microsoft/AirSim/blob/main/AirLib/include/vehicles/multirotor/MultiRotorParams.hpp)
- FlightGoggles: a single collider sphere of radius 0.15 m; on a collision message the dynamics node resets the vehicle state, the low-pass filter and the PID, and disarms (unless `ignore_collisions`). — [FlightGoggles drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml), [uav_dynamics_node.cpp](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles_uav_dynamics/src/flightgoggles_uav_dynamics_node.cpp)
- gym-pybullet-drones takes a collision cylinder (height, radius, z offset) from the URDF and lets PyBullet resolve contacts. — [BaseAviary.py](https://github.com/utiasDSL/gym-pybullet-drones/blob/main/gym_pybullet_drones/envs/BaseAviary.py)
- Flightmare's dynamics only clamp the vehicle to an axis-aligned world box (+/-100 m). — [flightmare quadrotor.cpp](https://github.com/uzh-rpg/flightmare/blob/master/flightlib/src/objects/quadrotor.cpp)
- Betaflight crash detection/recovery (off by default): triggers when the motor mix is saturated (mix range >= 1), the gyro derivative exceeds `crash_dthreshold = 50`, the rate error exceeds `crash_gthreshold = 400` deg/s and the setpoint is below `crash_setpoint_threshold = 350` deg/s; depending on the mode it either disarms (`ARMING_DISABLED_CRASH_DETECTED`) or self-levels; recovery levels the craft for up to `crash_time = 500` ms until within `crash_recovery_angle = 10` deg and `crash_recovery_rate = 100` deg/s; I-term is reset. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c)
- Runaway-takeoff prevention (on by default): disarms if the PID sum stays above 600 (60 %) for 75 ms shortly after arming; deactivates after 500 ms of accumulated flight above 20 % throttle. — [core.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/core.c), [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c)
- Impact disarm: if throttle has been raised, sticks are centred (<5 %) and throttle is <5 %, the FC disarms when accelerometer jerk exceeds `landing_disarm_threshold` (default 0 = off; "relatively safe values are around 100"). In 2026.12, GPS-rescue and failsafe landings disarm on impact by default with a built-in threshold of 70. — [pid.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/pid.c), [2026.12 release notes](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/release/Betaflight-2026-12-Release-Notes.md)
- Arming is blocked by, among others, `THROTTLE` (not low), `ANGLE` (not level enough), `CRASH_DETECTED`, `RUNAWAY_TAKEOFF`, `CRASHFLIP`, `FAILSAFE`, `NOPREARM`, `ARM_SWITCH`. — [runtime_config.h @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/runtime_config.h)
- Crash-flip ("turtle") mode: the mixer is bypassed; roll/pitch stick direction selects which motors spin (reversed), with exclusive roll or pitch unless the stick is within 30 deg of a diagonal, or yaw if yaw deflection dominates; power is proportional to stick deflection beyond a deadband; with an accelerometer, power fades to zero after about 90 deg of rotation and with rotation rate above `crashflip_rate * 10` deg/s (default 30, i.e. 300 deg/s); `crashflip_auto_rearm` allows normal arming once upright. — [mixer.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer.c), [mixer_init.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/flight/mixer_init.c)
- EzLanding (4.5 onward, off by default) limits how far airmode can raise throttle and attenuates I-term when throttle is low and sticks are centred, to reduce bouncing on landing. — [4.5 release notes](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/release/Betaflight-4-5-Release-Notes.md)

### Inferences
- **Recommended crash model for a browser/real-time trainer [ESTIMATE]:**
  - *Collision shape:* one sphere per motor/prop (radius about 0.07 m at each arm tip for a 5-inch) plus a small box or capsule for the body and battery. Five primitives give believable tumbling and gate-clipping at negligible cost; convex hulls add little. A single 0.15 m sphere (FlightGoggles) is enough for pass/fail gate checks only.
  - *Response:* impulse-based with restitution about 0.2-0.4 against hard surfaces (carbon and props absorb more energy than AirSim's 0.55 suggests) and friction 0.5-0.8; apply the impulse at the contact point so that hits spin the quad. Use continuous or sub-stepped collision checks: at 40 m/s the quad moves 4 cm per 1 ms step and 67 cm per 60 Hz frame.
  - *Prop strike:* if a prop sphere touches geometry while that motor is spinning, cut that motor's thrust (for example to 0-30 %) for 100-300 ms and add a torque kick. The PID loop then saturates the other motors, which reproduces the real "clip a gate and tumble" behaviour and can trip the cited crash and runaway logic.
  - *Crash decision:* declare a crash and disarm when impact speed along the contact normal exceeds a threshold (for example 5-8 m/s for trainers, with a "durable" option for beginners), or when the quad comes to rest inverted. Otherwise let it bounce and fly on, which is what real freestyle "taps" do.
  - *After the crash:* offer turtle mode as in the cited logic (stick direction spins the two motors on that side in reverse until the craft has rotated about 90 deg) or an instant reset; block re-arming unless throttle is low, mirroring `ARMING_DISABLED_THROTTLE`.
- Ground contact while armed needs care: with airmode on and I-term active, a quad sitting on the ground will wind up and flip, as in reality. Zero the I-term and/or apply an EzLanding-like rule while ground contact is detected and throttle is low, or new pilots will find take-off and landing harder than real life.

### Gaps
- No commercial FPV simulator's collision, damage or prop-strike model was found documented; the recommendations are my own synthesis.
- Restitution and friction values for carbon frames and props against ground, gates or trees were not sourced.
- The arming tilt limit (`small_angle`) and yaw-spin-recovery thresholds were not verified.

---

## 8. Camera model: uptilt, field of view, and perceived speed

### Takeaway
Only the firmware-side piece could be verified: Betaflight can rotate roll/yaw stick commands by the camera tilt angle, off by default. Typical uptilt and lens field-of-view figures below are recalled rather than sourced, but the geometric consequences (tilt sets cruise speed and where the horizon sits; wide FOV compresses the centre and exaggerates peripheral flow) follow from projection math.

### Cited Findings
- `fpv_cam_angle_degrees` (default 0) rotates the pilot's roll and yaw rate commands about the pitch axis: `roll' = roll*cos(a) - yaw*sin(a)`, `yaw' = yaw*cos(a) + roll*sin(a)`, so yaw stick turns the view about the camera's vertical axis instead of the frame's. — [rc.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/fc/rc.c), [pg/rx.c @2026.6.1](https://github.com/betaflight/betaflight/blob/2026.6.1/src/main/pg/rx.c)
- A research drone-racing simulator renders the onboard camera at 60 Hz, 640x480. — [FlightGoggles drone.yaml](https://github.com/mit-aera/FlightGoggles/blob/master/flightgoggles/config/drone/drone.yaml)
- Betaflight's 4.5 Angle mode adds "earth referencing" so that a pure yaw input while pitched forward gives a coordinated turn that keeps the horizon level in the camera. — [4.5 release notes](https://github.com/betaflight/betaflight.com/blob/master/docs/wiki/release/Betaflight-4-5-Release-Notes.md)

### Inferences
- **Typical values [RECALL - unverified]:** camera uptilt about 15-25 deg for beginners, cinewhoops and indoor whoops; 25-35 deg for freestyle; 35-50 deg (sometimes more) for racing. Common analog/digital FPV lenses: 2.5 mm about 130-140 deg diagonal, 2.1 mm about 150-160 deg, 1.8 mm about 160-170 deg on a 4:3 sensor; current digital systems advertise roughly 150-160 deg diagonal in their widest mode. These are fisheye figures: a rectilinear 2.1 mm lens on a 1/3-inch sensor (6 mm diagonal) would give only `2*atan(3/2.1) = 110 deg`.
- **Tilt sets the natural cruise speed [ESTIMATE from section 2 and 3 parameters]:** in level, unaccelerated flight the frame pitches forward by theta where `tan(theta) = drag/weight`, and the view is level when theta equals the camera tilt. Solving the level-flight force balance numerically with the section 2 and 3 parameter set (680 g) gives level-horizon speeds of about 10 m/s (35 km/h) at 20 deg, 14 m/s (49 km/h) at 30 deg, 17.5 m/s (63 km/h) at 40 deg, 21 m/s (77 km/h) at 50 deg and 26 m/s (95 km/h) at 60 deg; these inherit the uncertainty of the estimated drag coefficients. Below that speed the pilot sees mostly sky and must "look up through the top of the frame" to hover or land, which is why high tilt is hard for beginners. The simulator should make tilt adjustable from 0 to 60 deg and start trainees at 15-25 deg.
- **Rendering model:** place the camera at the nose, rotated up by the tilt angle about the body pitch axis. A rectilinear (standard perspective) projection cannot reach 150+ deg diagonal without extreme edge stretching; for realism render with a fisheye mapping (equidistant `r = f*theta`, or render a cube map and resample) for anything above roughly 120 deg horizontal. For a 4:3 image with 160 deg diagonal equidistant fisheye, the horizontal field is about 128 deg and the vertical about 96 deg. A cheaper acceptable compromise is a rectilinear 100-120 deg horizontal FOV, which is what many FPV sims expose as an "FOV" slider.
- **Perceived speed:** angular flow of a point at distance d passing abeam is `v/d` regardless of lens, but the image scale at the centre is proportional to focal length. A wider lens therefore makes the scene ahead look smaller and slower to approach (gates appear farther away and "pop" late), while packing more fast-moving near-field ground and edges into the periphery, which increases the sensation of speed and of proximity. Narrow FOV does the opposite: easier depth and gap judgment straight ahead, less speed sensation, less peripheral awareness. Uptilt compounds this: more tilt puts more ground rush in the lower frame at speed. For skill transfer the sim's FOV, aspect ratio and tilt should match the trainee's real camera and goggles, since timing of turns is learned against apparent gate size.
- **Latency and frame rate matter to feel** as much as FOV: analog and low-latency digital FPV links are roughly 20-40 ms glass-to-glass [RECALL - unverified], so a sim running at 60+ fps with low input lag is in the same range; adding a selectable 20-30 ms video delay would mimic real goggles.

### Gaps
- No manufacturer or review data for FPV camera lens FOV (Caddx, Foxeer, RunCam, DJI, Walksnail, HDZero) or typical uptilt by flying style was retrievable; the figures above are recalled.
- No published human-factors study on FOV or camera tilt versus perceived speed in FPV flight was searched or found.
- Default FOV and camera-tilt settings used by VelociDrone, Liftoff and other FPV sims were not obtained.
- Video-link latency figures are recalled, not sourced.
