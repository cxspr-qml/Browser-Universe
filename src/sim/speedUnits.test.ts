import assert from 'node:assert/strict';
import test from 'node:test';
import type { ControlInput } from '../types/space';
import { AU_TO_U, CRUISE_MAX, LANDING_PARK_THROTTLE, LEVER_T_MAX, LEVER_T_MID, LEVER_U_MID } from './constants';
import { computeTargetCruiseSpeed, rawThrottleToU } from './flightMetrics';
import { createShipStateForSystem, stepFlightPhysics } from './flightPhysics';
import {
  KM_PER_U, SpeedUnitFormatter, computeGamma, createSpeedReadout, formatSpeedInstant,
} from './speedUnits';
import { generateSystemFromCoords } from './systemGen';

function assertClose(actual: number, expected: number, eps: number, msg?: string): void {
  assert.ok(Math.abs(actual - expected) <= eps, `${msg ? `${msg}: ` : ''}expected ${actual} within ${eps} of ${expected}`);
}

test('zero-point hold (0..3%) returns exact 0 target speed and damps drift in open space', () => {
  for (const t of [0, 0.005, 0.015, 0.025, LANDING_PARK_THROTTLE]) {
    assert.equal(computeTargetCruiseSpeed(0, t, true, false), 0);
    assert.equal(computeTargetCruiseSpeed(200, t, true, false), 0);
    assert.equal(computeTargetCruiseSpeed(0.5 * AU_TO_U, t, true, false), 0);
  }
  assert.equal(computeTargetCruiseSpeed(0.5 * AU_TO_U, 0.5, false, false), 0);
  assert.equal(computeTargetCruiseSpeed(200, Number.NaN, true, false), 0);

  const sys = generateSystemFromCoords(14, -3, 8, 'single');
  const s = createShipStateForSystem(sys);
  s.posX = 0; s.posY = 5e6; s.posZ = 0;
  s.velX = 0; s.velY = 0; s.velZ = -1000;
  const hold: ControlInput = { stickX: 0, stickY: 0, engineOn: true, throttle: LANDING_PARK_THROTTLE, surgeTrigger: false };
  const dt = 0.05;
  for (let i = 0; i < 40; i++) stepFlightPhysics(s, hold, sys, i * dt, dt);
  assert.ok(Math.abs(s.velZ) < 10, `expected zero-point hold drift damping, got velZ=${s.velZ}`);
});

test('gravity-well curve (0..65% lever) stays slow near planets and fast in deep space', () => {
  assertClose(rawThrottleToU(0), 0, 1e-9);
  assertClose(rawThrottleToU(LEVER_T_MID), LEVER_U_MID, 1e-9);
  assertClose(rawThrottleToU(LEVER_T_MAX), 1, 1e-9);

  // Near planet (alt = 200 u): vWell = 340 u/s.
  const vNear25 = computeTargetCruiseSpeed(200, 0.25, true, false);
  const vNear50 = computeTargetCruiseSpeed(200, LEVER_T_MID, true, false);
  assert.ok(vNear25 > 70 && vNear25 < 85, `expected ~77 u/s at alt=200 t=0.25, got ${vNear25}`);
  assertClose(vNear50, 340, 1e-6);

  // Deep space (alt = 0.5 AU): vWell = 56,240 u/s (~0.093c).
  const vDeep50 = computeTargetCruiseSpeed(0.5 * AU_TO_U, LEVER_T_MID, true, false);
  assertClose(vDeep50, 56240, 1e-6);
  const betaDeep50 = (vDeep50 * KM_PER_U) / 299792.458;
  assert.ok(betaDeep50 > 0.091 && betaDeep50 < 0.095, `expected ~0.093c at 0.5 AU, got ${betaDeep50}`);
});

test('relativistic cruise (65..100% lever) climbs smoothly to 600,000 u/s (0.990c)', () => {
  const vMid = computeTargetCruiseSpeed(1.5 * AU_TO_U, LEVER_T_MID, true, false);
  const v75 = computeTargetCruiseSpeed(1.5 * AU_TO_U, 0.75, true, false);
  const vMax = computeTargetCruiseSpeed(1.5 * AU_TO_U, LEVER_T_MAX, true, false);
  assertClose(vMid, 60606, 1e-6);
  assert.ok(v75 > vMid && v75 < vMax, `expected strictly increasing cruise: ${vMid} < ${v75} < ${vMax}`);
  assertClose(vMax, CRUISE_MAX, 1e-6);

  // Monotonic across entire throttle sweep above zero-point hold.
  let prev = 0;
  for (let i = 31; i <= 990; i++) {
    const t = i / 1000;
    const v = computeTargetCruiseSpeed(0.8 * AU_TO_U, t, true, false);
    assert.ok(v > prev, `not strictly increasing at t=${t}: ${prev} -> ${v}`);
    prev = v;
  }
});

test('SpeedUnitFormatter enforces hysteresis and 150 ms dwell guard with zero flicker', () => {
  const fmt = new SpeedUnitFormatter();
  const out = createSpeedReadout();
  const uPerMS = 1 / (KM_PER_U * 1000);
  const uPerKmS = 1 / KM_PER_U;

  // Starts at m/s.
  fmt.format(500 * uPerMS, 0, out);
  assert.equal(out.unit, 'm/s');
  assert.equal(out.fullText, '500 m/s');

  // Crossing >= 1000 m/s within dwell window holds m/s.
  fmt.format(1050 * uPerMS, 100, out);
  assert.equal(out.unit, 'm/s');

  // After 150 ms dwell, promotes to km/s.
  fmt.format(1050 * uPerMS, 150, out);
  assert.equal(out.unit, 'km/s');

  // Dropping to 920 m/s stays in km/s due to hysteresis (down < 900 m/s).
  fmt.format(920 * uPerMS, 400, out);
  assert.equal(out.unit, 'km/s');

  // Dropping below 900 m/s after dwell returns to m/s.
  fmt.format(880 * uPerMS, 600, out);
  assert.equal(out.unit, 'm/s');

  // Promote to c at >= 3000 km/s (dwell satisfied since last change at 600 ms).
  fmt.format(3050 * uPerKmS, 800, out);
  assert.equal(out.unit, 'c');

  // Oscillate inside [2550, 3000) km/s -> stays in c with zero flicker.
  fmt.format(2600 * uPerKmS, 1000, out);
  assert.equal(out.unit, 'c');
  fmt.format(2950 * uPerKmS, 1200, out);
  assert.equal(out.unit, 'c');

  // Drop below 2550 km/s inside dwell window (100 ms since 800 ms? No, 850 ms).
  fmt.format(2500 * uPerKmS, 850, out);
  assert.equal(out.unit, 'c');

  // Reset restores initial m/s state.
  fmt.reset();
  fmt.format(2500 * uPerKmS, 0, out);
  assert.equal(out.unit, 'km/s');
});

test('SpeedUnitFormatter Lorentz badge hysteresis and computeGamma stability at 0.99c', () => {
  const fmt = new SpeedUnitFormatter();
  const out = createSpeedReadout();
  const cInU = 606060.61;

  fmt.format(0.045 * cInU, 0, out);
  assert.equal(out.showGamma, false);

  fmt.format(0.05 * cInU, 200, out);
  assert.equal(out.showGamma, true);

  // Hysteresis holds badge between 0.04 and 0.05.
  fmt.format(0.042 * cInU, 400, out);
  assert.equal(out.showGamma, true);

  fmt.format(0.039 * cInU, 600, out);
  assert.equal(out.showGamma, false);

  const g0 = computeGamma(0);
  const g99 = computeGamma(0.99);
  const gClamp = computeGamma(1.5);
  assertClose(g0, 1.0, 1e-9);
  assertClose(g99, 1 / Math.sqrt(1 - 0.99 * 0.99), 1e-6);
  assert.ok(Number.isFinite(gClamp) && gClamp > 70 && gClamp < 72, `clamped gamma=${gClamp}`);
  assert.equal(computeGamma(Number.NaN), 1);

  fmt.format(CRUISE_MAX, 1000, out);
  assert.equal(out.unit, 'c');
  assert.equal(out.fullText, '0.990c');
  assertClose(out.gamma * out.properTimeRate, 1.0, 1e-9);

  assert.equal(formatSpeedInstant(0), '0 m/s');
  assert.equal(formatSpeedInstant(CRUISE_MAX), '0.990c');
});
