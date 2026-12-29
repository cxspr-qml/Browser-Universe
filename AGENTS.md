# Browser-Universe Engineering Contract

Repository-wide technical invariants, architecture boundaries, GPU budgets, physics specifications, and contributor standards. Every change merged to this repository must satisfy these rules.

## Stack & Target Platform

- **Runtime**: React 19, Vite, TypeScript, Three.js (**WebGL2 only**).
- **Assets**: 100% procedural. Zero external `.glb`, `.png`, `.jpg`, or `.mp3` assets.
- **Form Factors & Hardware Floor**: PWA targeting mobile and tablet — OnePlus 13 portrait (`390x844`), OnePlus Pad Go landscape (`1000x600`, Helio G99 / Mali-G57 MC2 GPU floor), and desktop (`1440x900`).

## Architecture & Mali-G57 MC2 Guardrails

1. **React Isolation**
   - `src/App.tsx` and `src/components/` are a thin UI shell only.
   - All imperative Three.js lifecycle, rendering, input, and simulation logic belongs under `src/engine/`, `src/sim/`, `src/render/`, and `src/cockpit/`.
   - **Never** call React `useState` inside `requestAnimationFrame`.
   - Implement complete, idempotent `engine.dispose()` to handle React StrictMode double-mounts and system transitions without leaking GPU resources.

2. **Modularity & Line Budget**
   - Keep every source file under **300 lines**. Split cohesive subsystems rather than growing monoliths.
   - Zero external binary assets; synthesize geometry, textures (`CanvasTexture`), cubemaps, and shaders procedurally.

3. **Mali-G57 MC2 GPU Floor**
   - **Forbidden**:
     - `WebGPURenderer`
     - `MeshPhysicalMaterial`
     - `MeshStandardMaterial`
     - `logarithmicDepthBuffer`
     - `UnrealBloomPass` / `EffectComposer`
     - `discard` in fragment shaders
     - Real-time reflection passes (per-frame `CubeCamera`, planar reflection FBOs, or auxiliary reflection cameras)
   - **Required**:
     - Custom GLSL `ShaderMaterial` with `highp` precision for positions, procedural noise, and Fresnel math
     - Device pixel ratio clamped to `DPR <= 1.5`
     - Pre-allocated scratch `Vector3`, `Quaternion`, and `Matrix4` instances (zero per-frame allocations inside the simulation or render loop)

4. **Three-Control Purity & Free-Look**
   - Expose **only** three primary flight controls: `Engine On`, `WARP` (`J`), and `STICK` (`WASD` / Arrow keys / `Space`).
   - Support 360° open-canvas free-look drag that re-centers on `STICK` input or double-tap.
   - Zero HUD overlap in both portrait and landscape viewports.

5. **Iframe-Safe PWA Registration**
   - Register Service Workers **only** when `import.meta.env.PROD && window.self === window.top`.

## Orbital Physics & Scale Invariants

### System Topologies & Gravity Isolation

- **Single-Star Systems (~78%)**: Star A is strictly stationary at `(0, 0, 0)` in float64 world space (`vel = [0, 0, 0]`; axial spin only, zero translation). Stars and planets never enter pairwise N-body gravity integration.
- **Binary Star Systems (~14%)**: Only in binary systems do Star A and Star B orbit their fixed barycenter `(0, 0, 0)` analytically on opposite phases:
  - `thetaB = thetaA + Math.PI`
  - `aA = aBin * (MB / (MA + MB))`
  - `aB = aBin * (MA / (MA + MB))`
  - Circumbinary planets start at `a >= 3.5 * aBin`.
- **Black Hole / Remnant Systems (~8%)**: Stationary event horizon and tilted accretion disc centered at `(0, 0, 0)`.
- **Analytic Keplerian Planets & Moons**: Deterministic closed-form evaluation from simulation time `t`:
  - Mean anomaly `M = M0 + omega * t`
  - Two-iteration Newton-Raphson solve for eccentric anomaly `E`
  - Rotate orbital plane by inclination `i`, ascending node `Omega`, and argument of periapsis `omegaP`
  - Planets must never decay into the central star or collide.
- **Ship-Only Gravity**: Softened inverse-square gravity acts **only** on the player ship; celestial bodies are immutable by ship or pairwise forces.

### AU-Proportional Spacing & Keplerian Speed

- Derive system radii and orbital distances from two single tunable constants:
  - `R_STAR_DEFAULT_U = 2800`
  - `AU_IN_RSTAR = 80.0` (`1 AU = 224,000 u`; expose `AU_IN_RSTAR` as the single scaling constant)
- Procedural systems sample 5–8 planets across authentic AU bands (slight seeded variation allowed while preserving wide real-universe separation):
  - **Inner rocky**: Mercury `0.387 AU` (`31.0 R★`, `86,710 u`), Venus `0.723 AU` (`57.9 R★`, `162,026 u`), Earth `1.000 AU` (`80.0 R★`, `224,000 u`), Mars `1.524 AU` (`121.9 R★`, `341,304 u`)
  - **Frost-line asteroid belt**: `2.70 AU` (`216 R★`, `604,800 u`) — single `InstancedMesh` (`<= 900` mobile / `<= 1800` desktop)
  - **Outer gas & ice giants**: Jupiter `5.204 AU` (`416.4 R★`, `1,165,786 u`), Saturn `9.583 AU` (`766.6 R★`, `2,146,502 u`), Uranus `19.218 AU` (`1,537.5 R★`, `4,304,922 u`), Neptune `30.110 AU` (`2,408.8 R★`, `6,744,727 u`)
  - Use anti-aliased `fwidth()` rings on ringed giants.
- **Angular Velocity**:
  - Anchor `OMEGA_1AU_RAD_S = (42 * Math.PI) / (180 * 220)` (`0.003332 rad/s`, ~`0.191 deg/s`) so a 1 AU planet crosses a 42° portrait viewport in 220 s (3m 40s) and shifts 23°–29° over 2–2.5 minutes without looking fast frame-to-frame.
  - Scale every orbit by Kepler's 3rd Law: `omega_k = OMEGA_1AU_RAD_S * Math.pow(a_AU, -1.5)`.

## Rendering Pipeline, Flight & Warp

### Two-Pass Depth & Logarithmic C1 Horizon Compression

- Render with `renderer.autoClear = false`:
  1. Space stage: `near = 4`, `far = 45000`
  2. `renderer.clearDepth()`
  3. Cockpit stage: `near = 0.08`, `far = 12`
- Compute float64 camera-relative distance `r`, then compress with `D0 = 4000`, `L = 4800`:
  - `r' = r <= D0 ? r : D0 + L * Math.log1p((r - D0) / L)`
- Scale uniformly by `s = r' / r` to preserve exact angular diameter with 96×–2,908× 24-bit depth margin out to `20,000,000 u`.
- Apply the parent planet's scale factor `s` to its rings and moons as a cluster so rings and moons never clip.

### Adaptive Supercruise, Co-Moving SOI & Warp Drive

- **Supercruise (`Engine On`)**: `v(d) = clamp(300 + 0.08 * d, 300, 600000)`, where `d` is distance to the active target or nearest body (planet hops ~34–65 s, star approaches ~42–84 s).
- **Co-Moving Planetary SOI**: For `r_SOI = max(8 * R, 0.015 * a_k)`, blend the ship's position with the planet's analytic frame displacement `r_k(t) - r_k(t - dt)` using `smoothstep(0.75 * r_SOI, r_SOI, d)` so approaches remain rock-steady.
- **Warp Drive**: 3 s transition, full GPU `.dispose()` of the outgoing star system (geometries, materials, textures, instanced buffers), Milky Way cubemap rotation, and safe arrival perched beside a sunlit planet oriented toward the central star(s).

## Aerospace Cockpit & Shader Contract

### Faceted Observation Bridge Geometry

- Build a single watertight, angular, faceted aerospace bridge from a shared parametric `NODES` vertex dictionary:
  - **Budget**: `< 4,500` triangles, `<= 5` draw calls. Zero floating struts, zero curved ovoid sill/crown balloon ribs.
- **Canopy & Frame**: Low-profile octagonal/hexagonal faceted forward canopy (`y = -0.34` sill waist to `y = +0.62..0.76` brow/spine) with sharply raked chamfered titanium-carbon A-pillars (`38°–42°` rake) and **twin parallel overhead spine beams** flanking a panoramic skylight (no round crown ring).
- **Flight Deck**: Multi-tiered recessed deck — tucked lifting-body floor bulkhead (`y = -0.92`) with cyan footwell channels (`#3CE3F0`), center pedestal, angled side armrests/aux consoles with subtle amber indicator bars (`#F59E0B`), and sloped forward console hosting the existing `512x256` `CanvasTexture` MFD.
- **Rear Observation Bulkhead**: Flat planar glass panel canted `~8°` forward framing all **6 existing weathered Earth-memory stickers** cleanly without distortion or Z-fighting.

### Hull & Baked-Reflection Glass Shaders

- **Machined Hull Shader** (opaque `ShaderMaterial`, no PBR): procedural brushed titanium-carbon grain, crisp recessed panel seams with bevel lip, directional starlight, Fresnel edge rim, and subtle upward cyan console bounce.
- **Canopy Glass Shader** (`ShaderMaterial`, `transparent: true`, `depthWrite: false`, zero extra cameras/FBOs, `< 0.3 ms/frame` on Mali-G57 MC2):
  - Sample the already-baked Milky Way cubemap (`uEnvMap`) via `reflect(-V, Nrefl)`, blended using Schlick Fresnel (`F0 = 0.04`) with alpha clamped to `0.04–0.28` so stars and planets stay clear.
  - Layer view-dependent static diagonal specular glare bands, ultra-faint procedural micro-scratches, grazing-angle thin-film anti-glare iridescence (`#4EE0FF` → `#A78BFA`), and soft static cyan MFD bounce along the lower front windshield.
  - Attenuate reflections to `0.6x` on the rear bulkhead panel so all 6 Earth-memory stickers remain sharp.

## Repository Hygiene & Code Style

- **Directory Layout**: Keep modules organized cleanly under `src/engine/`, `src/sim/`, `src/render/`, `src/cockpit/`, `src/components/`, and `src/types/` (consolidating legacy `src/shaders/` and `src/world/` modules cleanly where touched).
- **TypeScript Strictness**: Enforce `strict: true`, zero `any`, zero `@ts-ignore`, zero unused imports/variables, and zero dead files.
- **Cleanliness**: Remove generator boilerplate, prototype hacks, commented-out blocks, placeholder `TODO`s, and redundant wrapper functions. Keep `package.json`, `tsconfig.json`, `vite.config.ts`, `.gitignore`, and `README.md` crisp and production-grade.
- **Formatting**: Follow consistent repository formatting and lint rules across every file.
- **Code Style**:
  - Idiomatic, self-documenting TypeScript and GLSL with short, single-responsibility functions and domain-accurate aerospace/astrophysics identifiers.
  - Comments explain **why** (physics invariants, depth-buffer math, GPU trade-offs), never **what**.
  - No step-by-step narrative comments, no decorative ASCII banners, no emojis in code or comments, and no meta-commentary or boilerplate prose in source files, comments, `README.md`, or commit messages.

## Git & Commit Discipline

- Make small, atomic, reviewable commits — never bundle unrelated changes into one large commit.
- Follow Conventional Commits (`type(scope): imperative summary`), e.g.:
  - `fix(orbits): lock single stars at origin and switch planets to analytic Keplerian ellipses`
  - `feat(cockpit): replace curved canopy with faceted aerospace bridge and baked env-map glass`
  - `refactor(render): switch horizon compression to logarithmic C1 scale`
  - `chore(repo): clean up unused modules and tighten tsconfig`
- Keep commit bodies concise and factual: problem → fix → verification.
- Never include co-author trailers, tool watermarks, or automated boilerplate footers.

## Verification Gate

Before considering any milestone complete, verify:

1. `npx tsc --noEmit` exits `0` with zero errors.
2. `npm run build` exits `0` cleanly.
3. Automated simulation check confirms:
   - Single star position stays strictly `(0, 0, 0)` over 600 simulated seconds.
   - All planets remain on exact Keplerian ellipses with zero star collisions.
   - A 1 AU planet sweeps ~42° in ~220 s.
   - Binary star pairs orbit their barycenter cleanly on opposite phases.
4. Browser verification at Mobile Portrait (`390x844`), Tablet Landscape (`1000x600`), and Desktop (`1440x900`) confirms:
   - Zero console or WebGL errors.
   - Faceted angular aerospace cockpit with watertight seams and zero floating struts.
   - Subtle baked glass reflections visible without obscuring stars or planets.
   - All 6 rear Earth-memory stickers intact and legible.
   - Wide AU-scale separation between central star(s) and planets.
   - Three consecutive Warp jumps succeed with clean GPU memory disposal.

## Pass & Graphics Guardrails (Pass 9+)

- **Pass Naming & Tagging**: Use whole-number pass names only (`Pass 9`, `Pass 10`, ...). Always tag `pass-<N-1>-stable` before starting Pass `N`.
- **Line & Allocation Budgets**: Strict `< 300` lines per source file under `src/`, 100% procedural, zero GC allocations in `requestAnimationFrame`, physics, or render loops.
- **60 fps Cross-Platform Floor & Dynamic DPR**: Locked 60 fps floor across Mali-G57 MC2, iPhone Safari WebKit WebGL2, and desktop. Automatic dynamic DPR scaler (`src/engine/dynamicDpr.ts`) steps `1.5 -> 1.0` when rolling frame time exceeds `16.8 ms` and recovers gently below `13.5 ms`.
- **GLSL ES 3.00 Strictness**: Never use GLSL ES 3.00 reserved keywords (`active`, `sample`, `filter`, `output`, `input`, etc.) or `discard` / `gl_FragDepth`. In `mediump` fragment shaders, scale small squared distances by `100.0` (e.g. `dot(v * 10.0, v * 10.0)`) to avoid FP16 underflow.
- **Aesthetic Discipline**: Heavy realism first, subtle awe second. Keep the central forward viewport clean and legible across canopy optics, star streaks, and planetary dives.
- **Protected Baseline Subsystems**: Keep current planet/star sizes, `src/cockpit/cockpitGeometry.ts`, `src/engine/shaders/cockpitShaders.ts`, and `src/shaders/systemShaders.ts` untouched. Pass 11 authorizes the procedural Aether observatory under `src/cockpit/aether/` (default cockpit; classic bridge remains selectable via `?cockpit=classic`) and removal of `src/components/GravityWellHud.tsx` (folded into the curved Aether HUD canvas), all subject to zero-PBR, zero-`discard`, zero-GC, and strict `< 300`-line file rules. Custom 4D black hole tesseract rendering is reserved for future passes.
- **Active Pass 8/9 Constants (`src/sim/constants.ts`)**: `R_STAR_DEFAULT_U = 18600`, decoupled `AU_TO_U = 224000`, `SPACE_FAR = 100000`, `HORIZON_D0 = 8000`, `HORIZON_L = 12000`, and `THROTTLE_DETENTS = [0, 0.1, 0.25, 0.35, 0.5, 0.75, 0.99]`.
