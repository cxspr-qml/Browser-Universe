export const R_STAR_DEFAULT_U = 2800;
export const AU_IN_RSTAR = 80.0;
export const AU_TO_U = R_STAR_DEFAULT_U * AU_IN_RSTAR;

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

export const BINARY_SEPARATION_U = 14000;
export const BINARY_CLEARANCE_FACTOR = 3.5;

export const CRUISE_BASE = 300;
export const CRUISE_SLOPE = 0.08;
export const CRUISE_MAX = 600000;

export const SOI_RADIUS_MULT = 18;
export const SOI_ORBIT_MULT = 0.04;
export const SOI_BLEND_INNER = 0.75;

// Logarithmic C1 horizon compression keeping 20M u safely inside SPACE_FAR.
export const HORIZON_D0 = 4000;
export const HORIZON_L = 4800;

export const SPACE_NEAR = 4;
export const SPACE_FAR = 45000;
export const COCKPIT_NEAR = 0.08;
export const COCKPIT_FAR = 12;

export const MAX_C_FRACTION = 0.99;
export const FROST_LINE_BASE_AU = 2.7;
export const STAR_RADIUS_MIN_U = 3000;
export const STAR_RADIUS_MAX_U = 10000;

export const THROTTLE_DETENTS = [0, 0.25, 0.5, 0.75, 0.9, 0.99] as const;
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
