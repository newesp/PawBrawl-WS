import { BRAWLER_RADIUS, resolveCircleArenaCollision } from '../domain/arena.js';

export interface MovablePosition {
  x: number;
  y: number;
}

/**
 * Pure movement & wall-collision step shared by server authoritative simulation
 * and client-side prediction/reconciliation so both produce identical trajectories.
 */
export function stepBrawlerMovement(
  pos: MovablePosition,
  moveX: number,
  moveY: number,
  speed: number,
  dt: number,
  tiles: Uint8Array,
): { x: number; y: number; collided: boolean } {
  let mx = moveX;
  let my = moveY;
  const magSq = mx * mx + my * my;
  if (magSq > 1) {
    const mag = Math.sqrt(magSq);
    mx /= mag;
    my /= mag;
  }

  const nextX = pos.x + mx * speed * dt;
  const nextY = pos.y + my * speed * dt;
  return resolveCircleArenaCollision(nextX, nextY, BRAWLER_RADIUS, tiles);
}
