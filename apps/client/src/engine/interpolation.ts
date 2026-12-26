import { getBrawlerConfig } from '@pawbrawl/core';
import type { SnapshotMessage, SnapshotProjectile } from '@pawbrawl/protocol';

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function dampFactor(rate: number, dt: number): number {
  if (dt <= 0) return 0;
  return 1 - Math.exp(-rate * dt);
}

export function interpolateProjectiles(
  prevProjectiles: readonly SnapshotProjectile[],
  nextProjectiles: readonly SnapshotProjectile[],
  t: number,
): SnapshotProjectile[] {
  if (t >= 1 || prevProjectiles.length === 0) {
    return nextProjectiles.slice();
  }

  const prevMap = new Map<number, SnapshotProjectile>();
  for (let i = 0; i < prevProjectiles.length; i++) {
    const p = prevProjectiles[i];
    if (p) prevMap.set(p.id, p);
  }

  return nextProjectiles.map((np): SnapshotProjectile => {
    const pp = prevMap.get(np.id);
    if (!pp) return np;
    return {
      ...np,
      x: lerp(pp.x, np.x, t),
      y: lerp(pp.y, np.y, t),
      z: lerp(pp.z, np.z, t),
    };
  });
}

export interface BrawlerMotionState {
  lastX: number;
  lastY: number;
  smoothedSpeed: number;
  moveBlend: number;
  bouncePhase: number;
  facingLeft: boolean;
}

export interface BrawlerVisualPose {
  readonly bobY: number;
  readonly squashX: number;
  readonly squashY: number;
  readonly rotation: number;
  readonly shadowScale: number;
  readonly facingSign: -1 | 1;
}

const TELEPORT_RESET_DIST = 120;
const MIN_MOVE_SPEED = 20;
const FULL_MOVE_SPEED = 180;
const MAX_BOB_PX = 3.0;
const MAX_SQUASH = 0.025;
const MAX_TILT_RAD = 0.035;
const FACING_HYSTERESIS = 0.12;

export function createBrawlerMotionState(
  x: number,
  y: number,
  aimAngle: number,
  initialPhase: number,
): BrawlerMotionState {
  return {
    lastX: x,
    lastY: y,
    smoothedSpeed: 0,
    moveBlend: 0,
    bouncePhase: initialPhase,
    facingLeft: Math.cos(aimAngle) < 0,
  };
}

/**
 * Advances frame-rate-independent procedural locomotion with smooth speed damping,
 * cusp-free cosine bounce/squash, and facing-flip hysteresis.
 */
export function stepBrawlerVisualMotion(
  state: BrawlerMotionState,
  x: number,
  y: number,
  aimAngle: number,
  dt: number,
  reset: boolean,
): BrawlerVisualPose {
  if (reset) {
    state.lastX = x;
    state.lastY = y;
    state.smoothedSpeed = 0;
    state.moveBlend = 0;
    state.facingLeft = Math.cos(aimAngle) < 0;
  } else {
    const safeDt = Math.max(dt, 1e-4);
    const dist = Math.hypot(x - state.lastX, y - state.lastY);
    state.lastX = x;
    state.lastY = y;

    if (dist <= TELEPORT_RESET_DIST) {
      const instantSpeed = dist / safeDt;
      state.smoothedSpeed += (instantSpeed - state.smoothedSpeed) * dampFactor(16, safeDt);
    }

    const targetBlend =
      state.smoothedSpeed > MIN_MOVE_SPEED
        ? Math.min(1, (state.smoothedSpeed - MIN_MOVE_SPEED) / (FULL_MOVE_SPEED - MIN_MOVE_SPEED))
        : 0;
    state.moveBlend += (targetBlend - state.moveBlend) * dampFactor(12, safeDt);
    if (state.moveBlend < 0.005) {
      state.moveBlend = 0;
    }

    state.bouncePhase += safeDt * (4 + 7 * state.moveBlend) * state.moveBlend;

    const aimCos = Math.cos(aimAngle);
    if (aimCos < -FACING_HYSTERESIS) {
      state.facingLeft = true;
    } else if (aimCos > FACING_HYSTERESIS) {
      state.facingLeft = false;
    }
  }

  const blend = state.moveBlend;
  const wave2 = Math.cos(state.bouncePhase * 2);
  const bobY = (0.5 - 0.5 * wave2) * MAX_BOB_PX * blend;
  const squash = 1 + wave2 * MAX_SQUASH * blend;
  const rotation = Math.sin(state.bouncePhase) * MAX_TILT_RAD * blend;
  const shadowScale = 1 - (bobY / MAX_BOB_PX) * 0.08;

  return {
    bobY,
    squashX: squash,
    squashY: 1 / squash,
    rotation,
    shadowScale,
    facingSign: state.facingLeft ? -1 : 1,
  };
}

export interface AutoAimTarget {
  readonly angle: number;
  readonly rangeRatio: number;
}

/**
 * Mirrors MatchSimulation auto-aim target priority (nearest visible enemy, then crate)
 * so mobile aim previews match where AUTO_AIM shots actually fire.
 */
export function findAutoAimTarget(
  snapshot: SnapshotMessage,
  localSlot: number,
): AutoAimTarget | undefined {
  const self = snapshot.brawlers.find((b) => b.slot === localSlot);
  if (!self) return undefined;

  const range = Math.max(1, getBrawlerConfig(self.brawlerId).attackRange);
  let bestDistSq = (range * 1.15) ** 2;
  let bestAngle: number | undefined;

  for (let i = 0; i < snapshot.brawlers.length; i++) {
    const other = snapshot.brawlers[i];
    if (!other || other.slot === localSlot) continue;
    const dx = other.x - self.x;
    const dy = other.y - self.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      bestAngle = Math.atan2(dy, dx);
    }
  }
  if (bestAngle !== undefined) {
    return {
      angle: bestAngle,
      rangeRatio: Math.max(0, Math.min(1, Math.sqrt(bestDistSq) / range)),
    };
  }

  let crateDistSq = (range * 1.05) ** 2;
  for (let i = 0; i < snapshot.crates.length; i++) {
    const crate = snapshot.crates[i];
    if (!crate) continue;
    const dx = crate.x - self.x;
    const dy = crate.y - self.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < crateDistSq) {
      crateDistSq = distSq;
      bestAngle = Math.atan2(dy, dx);
    }
  }
  if (bestAngle !== undefined) {
    return {
      angle: bestAngle,
      rangeRatio: Math.max(0, Math.min(1, Math.sqrt(crateDistSq) / range)),
    };
  }
  return undefined;
}

export function findAutoAimTargetAngle(
  snapshot: SnapshotMessage,
  localSlot: number,
): number | undefined {
  return findAutoAimTarget(snapshot, localSlot)?.angle;
}
