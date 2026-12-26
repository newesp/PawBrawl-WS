import { InputFlags } from '@pawbrawl/protocol';
import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_SIZE,
  TILE_SIZE,
  getTileAtWorld,
  isWallTile,
} from '../domain/arena.js';
import { SeededRng } from '../engine/SeededRng.js';
import { StateMachine } from '../engine/StateMachine.js';
import type {
  BrawlerEntity,
  CrateEntity,
  CubeEntity,
  MatchSimulation,
  PlayerInputState,
} from './MatchSimulation.js';

export type BotState = 'ROAM' | 'FARM_CRATE' | 'ENGAGE' | 'ESCAPE_POISON' | 'RETREAT_HEAL';

interface BotContext {
  sim: MatchSimulation;
  self: BrawlerEntity;
  rng: SeededRng;
  targetX: number;
  targetY: number;
  retargetTimer: number;
  nearestEnemy: BrawlerEntity | undefined;
  nearestEnemyDist: number;
  nearestCrate: CrateEntity | undefined;
  nearestCrateDist: number;
  nearestCube: CubeEntity | undefined;
  nearestCubeDist: number;
  output: PlayerInputState;
}

function steerWithObstacleAvoidance(
  ctx: BotContext,
  desiredAngle: number,
  speedWeight = 1,
): { moveX: number; moveY: number } {
  const probeDist = TILE_SIZE * 1.15;
  const candidateOffsets = [0, 0.55, -0.55, 1.1, -1.1, 1.8, -1.8];
  for (let i = 0; i < candidateOffsets.length; i++) {
    const angle = desiredAngle + (candidateOffsets[i] ?? 0);
    const px = ctx.self.x + Math.cos(angle) * probeDist;
    const py = ctx.self.y + Math.sin(angle) * probeDist;
    if (!isWallTile(getTileAtWorld(ctx.sim.tiles, px, py))) {
      return {
        moveX: Math.cos(angle) * speedWeight,
        moveY: Math.sin(angle) * speedWeight,
      };
    }
  }
  return {
    moveX: Math.cos(desiredAngle) * speedWeight,
    moveY: Math.sin(desiredAngle) * speedWeight,
  };
}

function evaluateEnvironment(ctx: BotContext): void {
  const { sim, self } = ctx;
  ctx.nearestEnemy = undefined;
  ctx.nearestEnemyDist = Infinity;
  for (let i = 0; i < sim.brawlers.length; i++) {
    const b = sim.brawlers[i];
    if (!b || !b.alive || b.slot === self.slot) continue;
    if (!sim.isBrawlerVisibleTo(self.slot, b)) continue;
    const dist = Math.hypot(b.x - self.x, b.y - self.y);
    if (dist < ctx.nearestEnemyDist) {
      ctx.nearestEnemyDist = dist;
      ctx.nearestEnemy = b;
    }
  }

  ctx.nearestCrate = undefined;
  ctx.nearestCrateDist = Infinity;
  for (let i = 0; i < sim.crates.length; i++) {
    const c = sim.crates[i];
    if (!c || !c.alive) continue;
    const dist = Math.hypot(c.x - self.x, c.y - self.y);
    if (dist < ctx.nearestCrateDist) {
      ctx.nearestCrateDist = dist;
      ctx.nearestCrate = c;
    }
  }

  ctx.nearestCube = undefined;
  ctx.nearestCubeDist = Infinity;
  for (let i = 0; i < sim.cubes.length; i++) {
    const cube = sim.cubes[i];
    if (!cube || !cube.alive) continue;
    const dist = Math.hypot(cube.x - self.x, cube.y - self.y);
    if (dist < ctx.nearestCubeDist) {
      ctx.nearestCubeDist = dist;
      ctx.nearestCube = cube;
    }
  }
}

function isNearPoison(ctx: BotContext): boolean {
  const distFromCenter = Math.hypot(ctx.self.x - ARENA_CENTER_X, ctx.self.y - ARENA_CENTER_Y);
  return distFromCenter > ctx.sim.currentPoisonRadius - 85;
}

function pickRandomSafePoint(ctx: BotContext): void {
  const safeR = Math.max(100, ctx.sim.currentPoisonRadius * 0.68);
  const angle = ctx.rng.range(0, Math.PI * 2);
  const r = ctx.rng.range(40, safeR);
  ctx.targetX = Math.max(120, Math.min(ARENA_SIZE - 120, ARENA_CENTER_X + Math.cos(angle) * r));
  ctx.targetY = Math.max(120, Math.min(ARENA_SIZE - 120, ARENA_CENTER_Y + Math.sin(angle) * r));
  ctx.retargetTimer = ctx.rng.range(2, 4);
}

/**
 * Finite-state-machine AI controller for Bots and disconnected human Brawlers.
 */
export class BotController {
  readonly slot: number;
  private readonly fsm: StateMachine<BotState, BotContext>;
  private readonly ctx: BotContext;

  constructor(sim: MatchSimulation, self: BrawlerEntity, seed: number) {
    this.slot = self.slot;
    this.ctx = {
      sim,
      self,
      rng: new SeededRng(seed),
      targetX: ARENA_CENTER_X,
      targetY: ARENA_CENTER_Y,
      retargetTimer: 0,
      nearestEnemy: undefined,
      nearestEnemyDist: Infinity,
      nearestCrate: undefined,
      nearestCrateDist: Infinity,
      nearestCube: undefined,
      nearestCubeDist: Infinity,
      output: { moveX: 0, moveY: 0, aimAngle: 0, aimRangeRatio: 1, flags: 0, inputSeq: 0 },
    };
    pickRandomSafePoint(this.ctx);

    this.fsm = new StateMachine<BotState, BotContext>(
      'ROAM',
      {
        ROAM: {
          onUpdate(ctx, dt): BotState | void {
            if (isNearPoison(ctx)) return 'ESCAPE_POISON';
            if (ctx.self.hp < ctx.self.maxHp * 0.35 && ctx.nearestEnemyDist < 360) {
              return 'RETREAT_HEAL';
            }
            if (ctx.nearestEnemy && ctx.nearestEnemyDist < ctx.self.config.attackRange * 1.15) {
              return 'ENGAGE';
            }
            if (ctx.nearestCube && ctx.nearestCubeDist < 360) {
              const angle = Math.atan2(
                ctx.nearestCube.y - ctx.self.y,
                ctx.nearestCube.x - ctx.self.x,
              );
              const steer = steerWithObstacleAvoidance(ctx, angle, 1);
              ctx.output.moveX = steer.moveX;
              ctx.output.moveY = steer.moveY;
              ctx.output.aimAngle = angle;
              return;
            }
            if (ctx.nearestCrate && ctx.nearestCrateDist < 420) {
              return 'FARM_CRATE';
            }

            ctx.retargetTimer -= dt;
            if (
              ctx.retargetTimer <= 0 ||
              Math.hypot(ctx.targetX - ctx.self.x, ctx.targetY - ctx.self.y) < 48
            ) {
              pickRandomSafePoint(ctx);
            }
            const angle = Math.atan2(ctx.targetY - ctx.self.y, ctx.targetX - ctx.self.x);
            const steer = steerWithObstacleAvoidance(ctx, angle, 0.9);
            ctx.output.moveX = steer.moveX;
            ctx.output.moveY = steer.moveY;
            ctx.output.aimAngle = angle;
          },
        },
        FARM_CRATE: {
          onUpdate(ctx): BotState | void {
            if (isNearPoison(ctx)) return 'ESCAPE_POISON';
            if (ctx.nearestEnemy && ctx.nearestEnemyDist < ctx.self.config.attackRange * 0.95) {
              return 'ENGAGE';
            }
            if (ctx.nearestCube && ctx.nearestCubeDist < 220) {
              return 'ROAM';
            }
            if (!ctx.nearestCrate) {
              return 'ROAM';
            }
            const angle = Math.atan2(
              ctx.nearestCrate.y - ctx.self.y,
              ctx.nearestCrate.x - ctx.self.x,
            );
            ctx.output.aimAngle = angle;
            ctx.output.aimRangeRatio = Math.max(
              0,
              Math.min(1, ctx.nearestCrateDist / Math.max(1, ctx.self.config.attackRange)),
            );
            if (ctx.nearestCrateDist > ctx.self.config.attackRange * 0.65) {
              const steer = steerWithObstacleAvoidance(ctx, angle, 1);
              ctx.output.moveX = steer.moveX;
              ctx.output.moveY = steer.moveY;
            } else {
              ctx.output.moveX = 0;
              ctx.output.moveY = 0;
            }
            if (ctx.nearestCrateDist < ctx.self.config.attackRange * 0.9 && ctx.self.ammo >= 1) {
              ctx.output.flags |= InputFlags.FIRE;
            }
          },
        },
        ENGAGE: {
          onUpdate(ctx): BotState | void {
            if (isNearPoison(ctx)) return 'ESCAPE_POISON';
            if (ctx.self.hp < ctx.self.maxHp * 0.3) return 'RETREAT_HEAL';
            if (!ctx.nearestEnemy || ctx.nearestEnemyDist > ctx.self.config.attackRange * 1.45) {
              return 'ROAM';
            }

            const enemy = ctx.nearestEnemy;
            const aim = Math.atan2(enemy.y - ctx.self.y, enemy.x - ctx.self.x);
            // Small deterministic jitter so bots feel fair rather than aimbots.
            ctx.output.aimAngle = aim + ctx.rng.range(-0.1, 0.1);
            ctx.output.aimRangeRatio = Math.max(
              0,
              Math.min(1, ctx.nearestEnemyDist / Math.max(1, ctx.self.config.attackRange)),
            );

            const idealRange = ctx.self.config.attackRange * 0.65;
            let moveAngle = aim;
            if (ctx.nearestEnemyDist < idealRange * 0.65) {
              moveAngle = aim + Math.PI;
            } else if (ctx.nearestEnemyDist <= idealRange * 1.2) {
              // Strafe laterally around the opponent.
              moveAngle = aim + (ctx.self.slot % 2 === 0 ? Math.PI / 2 : -Math.PI / 2);
            }
            const steer = steerWithObstacleAvoidance(ctx, moveAngle, 0.95);
            ctx.output.moveX = steer.moveX;
            ctx.output.moveY = steer.moveY;

            if (ctx.self.superCharge >= 100 && ctx.nearestEnemyDist < ctx.self.config.attackRange) {
              ctx.output.flags |= InputFlags.SUPER;
            } else if (
              ctx.self.ammo >= 1 &&
              ctx.nearestEnemyDist < ctx.self.config.attackRange * 1.05
            ) {
              ctx.output.flags |= InputFlags.FIRE;
            }
          },
        },
        ESCAPE_POISON: {
          onUpdate(ctx): BotState | void {
            if (!isNearPoison(ctx)) {
              return 'ROAM';
            }
            const angle = Math.atan2(ARENA_CENTER_Y - ctx.self.y, ARENA_CENTER_X - ctx.self.x);
            const steer = steerWithObstacleAvoidance(ctx, angle, 1);
            ctx.output.moveX = steer.moveX;
            ctx.output.moveY = steer.moveY;
            ctx.output.aimAngle = angle;
          },
        },
        RETREAT_HEAL: {
          onUpdate(ctx): BotState | void {
            if (isNearPoison(ctx)) return 'ESCAPE_POISON';
            if (ctx.self.hp >= ctx.self.maxHp * 0.72 || ctx.nearestEnemyDist > 520) {
              return 'ROAM';
            }
            const awayAngle = ctx.nearestEnemy
              ? Math.atan2(ctx.self.y - ctx.nearestEnemy.y, ctx.self.x - ctx.nearestEnemy.x)
              : Math.atan2(ARENA_CENTER_Y - ctx.self.y, ARENA_CENTER_X - ctx.self.x);
            const steer = steerWithObstacleAvoidance(ctx, awayAngle, 1);
            ctx.output.moveX = steer.moveX;
            ctx.output.moveY = steer.moveY;
            ctx.output.aimAngle = awayAngle + Math.PI;
          },
        },
      },
      this.ctx,
    );
  }

  get state(): BotState {
    return this.fsm.currentState;
  }

  update(dt: number): PlayerInputState {
    this.ctx.output.moveX = 0;
    this.ctx.output.moveY = 0;
    this.ctx.output.aimRangeRatio = 1;
    this.ctx.output.flags = 0;
    if (!this.ctx.self.alive) {
      return this.ctx.output;
    }

    evaluateEnvironment(this.ctx);
    this.fsm.update(this.ctx, dt);
    return this.ctx.output;
  }
}
