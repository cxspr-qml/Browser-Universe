# Browser-Universe

100% procedural WebGL2 space-flight PWA (Aether Drift) built with React 19, Vite, strict TypeScript, Tailwind CSS v4, and Three.js. Synthesizes all geometry, shaders, textures, and starfield cubemaps at runtime with zero external binary assets (`.glb`, `.png`, `.jpg`, or `.mp3`).

Targeted across mobile portrait (`390x844`), tablet landscape (`1000x600`, Helio G99 / Mali-G57 MC2 floor), and desktop (`1440x900`).

## Architecture

`src/App.tsx` and `src/components/` form a thin UI shell with zero `useState` calls inside `requestAnimationFrame`. All imperative simulation, rendering, input, and Three.js lifecycle logic lives outside React with idempotent `engine.dispose()` cleanup for React StrictMode double-mounts and system transitions.

```text
src/
├── types/        Canonical strict TypeScript domain types
├── sim/          Deterministic PRNG, star catalog, system generation,
│                 analytic Keplerian orbits, flight physics, SOI, warp state
├── render/       Logarithmic C1 horizon compression, system renderer,
│                 frost-line asteroid belt, atmosphere/dust/warp shaders
├── shaders/      Boot-time Milky Way cubemap bake, star/planet/ring/disc GLSL
├── cockpit/      Parametric faceted bridge geometry, glass panels,
│                 rear Earth-memory stickers texture, free-look controller
├── engine/       UniverseEngine, CockpitRig, CockpitScreen, InputController,
│                 titanium-carbon hull & glass shaders
└── components/   MinimalControls (Engine On, WARP, STICK)
```

Every source module is kept under 300 lines. Service Worker registration (`public/sw.js`) runs only when `import.meta.env.PROD && window.self === window.top`.

## Orbital Simulation & AU Scale

Celestial motion is deterministic and closed-form from simulation time `t`. Stars and planets never enter pairwise N-body gravity integration; softened inverse-square gravity acts only on the player ship.

| Topology | Frequency | Central Body Motion |
| --- | --- | --- |
| Single-star | ~78% | Stationary at `(0, 0, 0)` with axial spin only |
| Binary | ~14% | Analytic opposite-phase barycenter orbit (`thetaB = thetaA + PI`, `aA = aBin * MB / (MA + MB)`, `aB = aBin * MA / (MA + MB)`); circumbinary planets start at `a >= 3.5 * aBin` |
| Black hole / remnant | ~8% | Stationary event horizon and tilted accretion disc at `(0, 0, 0)` |

Planets and moons evaluate mean anomaly `M = M0 + omega * t`, solve eccentric anomaly `E` via two-iteration Newton-Raphson, and rotate by inclination `i`, ascending node `Omega`, and argument of periapsis `omegaP`.

Distances scale from two constants in `src/sim/constants.ts`:

- `R_STAR_DEFAULT_U = 2800`
- `AU_IN_RSTAR = 80.0` (`1 AU = 224,000 u`)
- `OMEGA_1AU_RAD_S = (42 * Math.PI) / (180 * 220)` (`~0.003332 rad/s`, `~0.191 deg/s`), scaled across orbits by Kepler's 3rd Law (`omega_k = OMEGA_1AU_RAD_S * a_AU^-1.5`) so a 1 AU planet crosses a 42° portrait viewport in 220 s.

| Band | Reference Distance | World Units |
| --- | --- | --- |
| Mercury | `0.387 AU` (`31.0 R★`) | `86,710 u` |
| Venus | `0.723 AU` (`57.9 R★`) | `162,026 u` |
| Earth | `1.000 AU` (`80.0 R★`) | `224,000 u` |
| Mars | `1.524 AU` (`121.9 R★`) | `341,304 u` |
| Frost-line asteroid belt | `2.70 AU` (`216.0 R★`) | `604,800 u` (single `InstancedMesh`: `<= 900` mobile / `<= 1800` desktop) |
| Jupiter | `5.204 AU` (`416.4 R★`) | `1,165,786 u` |
| Saturn | `9.583 AU` (`766.6 R★`) | `2,146,502 u` |
| Uranus | `19.218 AU` (`1,537.5 R★`) | `4,304,922 u` |
| Neptune | `30.110 AU` (`2,408.8 R★`) | `6,744,727 u` |

Procedural systems sample 5–8 planets across these bands with anti-aliased `fwidth()` rings on ringed giants.

## Rendering Pipeline

Frames render with `renderer.autoClear = false` in two depth stages:

1. **Space stage**: `near = 4`, `far = 45000`
2. **`renderer.clearDepth()`**
3. **Cockpit stage**: `near = 0.08`, `far = 12`

Camera-relative float64 distances `r` apply logarithmic C1 horizon compression (`HORIZON_D0 = 4000`, `HORIZON_L = 4800`):

```text
r' = r <= D0 ? r : D0 + L * log1p((r - D0) / L)
s  = r' / r
```

Each body scales uniformly by `s` to preserve exact angular diameter across 24-bit depth up to `20,000,000 u`. A planet's rings and moons inherit the parent planet's scale factor `s` as a cluster to prevent clipping, while lighting directions remain in uncompressed world space.

## Flight, SOI & Warp Drive

- **Adaptive supercruise (`Engine On`)**: `v(d) = clamp(300 + 0.08 * d, 300, 600000)`, where `d` is distance to the active target or nearest body.
- **Co-moving planetary SOI**: Inside `r_SOI = max(8 * R, 0.015 * a_k)`, ship position blends with the planet's analytic frame displacement `r_k(t) - r_k(t - dt)` via `smoothstep(0.75 * r_SOI, r_SOI, d)`.
- **Warp drive**: 3 s transition that disposes all outgoing system GPU resources (geometries, materials, textures, instanced buffers), rotates the baked Milky Way cubemap, resets cockpit free-look orientation, and arrives perched beside a sunlit planet facing the central star(s).

## Cockpit & Shaders

- **Faceted observation bridge**: Watertight angular structure built from a shared parametric `NODES` vertex dictionary (`< 4,500` triangles, `<= 5` draw calls), featuring `38°–42°` raked A-pillars, twin parallel overhead spine beams framing a skylight, recessed floor (`y = -0.92`) with cyan footwell channels (`#3CE3F0`), amber side console bars (`#F59E0B`), and a sloped console hosting the `512x256` `CanvasTexture` MFD.
- **Rear bulkhead**: Flat planar glass panel canted `~8°` forward displaying six procedural weathered Earth-memory stickers without distortion or Z-fighting.
- **Machined hull shader**: Opaque `ShaderMaterial` with procedural brushed titanium-carbon grain, `fwidth()` anti-aliased panel seams and bevel lips, directional starlight, Fresnel rim, and subtle upward cyan console bounce.
- **Baked-reflection glass shader**: Transparent `ShaderMaterial` (`depthWrite: false`) sampling the boot-time baked Milky Way cubemap via `reflect(-V, Nrefl)` with Schlick Fresnel (`F0 = 0.04`), alpha clamped to `0.04–0.28`, static diagonal glare bands, faint micro-scratches, thin-film iridescence (`#4EE0FF` to `#A78BFA`), lower windshield MFD bounce, and `0.6x` reflection attenuation on the rear bulkhead.

## Controls

| Control | Input | Action |
| --- | --- | --- |
| `Engine On` | Tap / `Space` | Toggle adaptive supercruise |
| `WARP` | Tap / `J` | Trigger 3 s warp jump to a new star system |
| `STICK` | Drag / `WASD` / Arrows | Attitude steering; re-centers free-look |
| Free-look | Drag open canvas / double-tap | 360° look around; double-tap or `STICK` re-centers |

## Mali-G57 MC2 GPU Constraints

- WebGL2 only with custom GLSL `ShaderMaterial` (`highp` precision for positions, noise, and Fresnel math).
- Device pixel ratio clamped to `DPR <= 1.5`.
- Pre-allocated scratch `Vector3`, `Quaternion`, and `Matrix4` instances (zero per-frame allocations in simulation or render loops).
- Forbidden APIs and passes: `WebGPURenderer`, `MeshPhysicalMaterial`, `MeshStandardMaterial`, `logarithmicDepthBuffer`, `UnrealBloomPass`, `EffectComposer`, fragment `discard`, and per-frame reflection cameras or FBOs.

## Development

Requires Bun (`1.2+`) or Node.js (`22+`).

```bash
bun install        # Install dependencies
npm run dev        # Start Vite dev server on port 3000
npm run lint       # Run strict TypeScript check (tsc --noEmit)
npm test           # Run orbital, SOI, flight, and warp simulation tests
npm run build      # Build production bundle to dist/
npm run preview    # Preview built dist/ bundle locally
npm run clean      # Remove dist/
```
