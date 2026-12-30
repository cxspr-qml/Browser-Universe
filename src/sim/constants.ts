import type { PlanetBiome } from '../types/space';

export const R_STAR_DEFAULT_U = 18600;
export const AU_IN_RSTAR = 80.0;
// Decoupled from R_STAR_DEFAULT_U so 30-50 AU stays inside SPACE_FAR = 100000
// and calibrated to CRUISE_MAX hop durations.
export const AU_TO_U = 224000;

export const SOLAR_AU_SLOTS = [
  0.387, 0.723, 1.0, 1.524, 5.204, 9.583, 19.218, 30.11,
] as const;

export const BELT_CENTER_AU = 2.7;
export const BELT_INNER_AU = 2.35;
export const BELT_OUTER_AU = 3.05;
export const BELT_THICKNESS_U = 8000;
export const BELT_MAX_MOBILE = 900;
export const BELT_MAX_DESKTOP = 1800;

// Calibrated so a 1 AU planet sweeps 42 deg in 4400 s (20x calmer than Pass 6).
export const OMEGA_1AU_RAD_S = (42 * Math.PI) / (180 * 4400);

// Sized so binary photospheres within [STAR_RADIUS_MIN_U, STAR_RADIUS_MAX_U] stay >= 2.4*(rA+rB) apart.
export const BINARY_SEPARATION_U = 160000;
export const BINARY_CLEARANCE_FACTOR = 3.5;

export const CRUISE_BASE = 300;
export const CRUISE_SLOPE = 0.08;
export const CRUISE_MAX = 600000;
export const ACCEL_RATE = 1.35;
export const DECEL_RATE_LOW = 1.15;
export const DECEL_REL_INERTIA = 2.0;

export const SOI_RADIUS_MULT = 18;
export const SOI_ORBIT_MULT = 0.04;
export const SOI_BLEND_INNER = 0.75;

// Logarithmic C1 horizon compression keeping 20M u safely inside SPACE_FAR.
export const HORIZON_D0 = 8000;
export const HORIZON_L = 12000;

export const SPACE_NEAR = 1.2;
export const SPACE_FAR = 100000;
export const COCKPIT_NEAR = 0.08;
export const COCKPIT_FAR = 12;

export const MAX_C_FRACTION = 0.99;
export const FROST_LINE_BASE_AU = 2.7;
export const STAR_RADIUS_MIN_U = 12000;
export const STAR_RADIUS_MAX_U = 120000;
export const STAR_FLOOR_U = 40;
export const STAR_FLOOR_GIANT_U = 60;

export const CUSHION_BY_BIOME: Record<PlanetBiome, number> = {
  earthlike: 1.18,
  barren: 1.16,
  desert: 1.16,
  scorched: 1.16,
  ice: 1.12,
  icegiant: 1.09,
  gas: 1.06,
};

export function getBiomeCushionRatio(biome: PlanetBiome): number {
  return CUSHION_BY_BIOME[biome] ?? 1.16;
}

export const LEVER_U_MID = 0.65;
export const LEVER_T_MID = 0.50;
export const LEVER_T_MAX = 0.99;
export const THROTTLE_DETENTS = [0, 0.1, 0.25, 0.35, 0.5, 0.75, 0.99] as const;

export const LANDING_CAPTURE_RATIO = 0.38;
export const LANDING_APPROACH_THROTTLE = 0.25;
export const LANDING_PARK_THROTTLE = 0.03;
export const LANDING_PARK_FRICTION = 8.0;
export const V_WELL_BASE = 240;
export const V_WELL_SLOPE = 0.50;
export const V_WELL_CAP = 60606;
export const SURFACE_CLEARANCE_U = 2.6;
export const GAS_DIVE_FLOOR_RATIO = 0.045;
// Exact GR escape cutoff where radial escape velocity equals 0.99c.
export const BH_LOCK_RATIO = 1 / (0.99 * 0.99);
export const SURGE_DURATION_S = 1.6;
export const SURGE_COOLDOWN_S = 4.0;
export const SURGE_IMPULSE_U = 120000;
export const MAX_REL_FOV_BOOST_DEG = 16.0;

export const RIM_EXIT_MIN_AU = 38;
export const RIM_EXIT_MAX_AU = 50;
export const RIM_MIN_BETA = 0.88;
export const RIM_MIN_THROTTLE = 0.90;
export const SKIP_INTERVAL_S = 38;
export const ARRIVAL_THROTTLE_MAX = 0.84;
export const EXPAND_DURATION_S = 2.4;

export const GRAV_SOI_PLANET_MULT = 10.0;
export const GRAV_SOI_STAR_MULT = 10.0;
export const GRAV_SOI_MOON_MULT = 8.0;
export const GRAV_PLANET_MU_FACTOR = 0.45;
export const GRAV_STAR_K = 0.22;
export const LANDING_BRAKE_RATIO = 0.18;
export const LANDING_TOUCHDOWN_V_U = 4.0;
export const LANDING_BRAKE_RATE = 7.0;
export const STELLAR_SKIM_RATIO = 1.001;
export const STELLAR_SKIM_CUSHION_H = 0.22;

