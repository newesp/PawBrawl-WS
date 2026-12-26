import {
  RingBuffer,
  SIM_DT,
  SLOW_SPEED_MULTIPLIER,
  getBrawlerConfig,
  stepBrawlerMovement,
} from '@pawbrawl/core';
import {
  BrawlerStateFlags,
  DEFAULT_MOVE_SPEED_MODE,
  type MoveSpeedModeValue,
  type SnapshotBrawler,
  type SnapshotMessage,
  getMoveSpeedMultiplier,
} from '@pawbrawl/protocol';
import { interpolateProjectiles, lerp, lerpAngle } from '../engine/interpolation.js';

interface TimedSnapshot {
  readonly receivedAtMs: number;
  readonly snapshot: SnapshotMessage;
}

interface PendingInput {
  readonly inputSeq: number;
  readonly moveX: number;
  readonly moveY: number;
  readonly dt: number;
}

/**
 * Provides smooth 100ms RingBuffer entity interpolation for remote entities
 * and Client-Side Prediction + Server Reconciliation for the local Brawler.
 */
export class SnapshotInterpolator {
  private readonly buffer = new RingBuffer<TimedSnapshot>(20);
  private readonly pendingInputs = new RingBuffer<PendingInput>(64);
  private readonly interpolationDelayMs = 100;
  private readonly roomSpeedMult: number;

  private prevPredictedX = 0;
  private prevPredictedY = 0;
  private predictedX = 0;
  private predictedY = 0;
  private localSpeedMult = 1;
  private initializedPrediction = false;

  constructor(moveSpeedMode: MoveSpeedModeValue = DEFAULT_MOVE_SPEED_MODE) {
    this.roomSpeedMult = getMoveSpeedMultiplier(moveSpeedMode);
  }

  pushSnapshot(
    snapshot: SnapshotMessage,
    localSlot: number,
    tiles: Uint8Array,
    nowMs: number,
  ): void {
    this.buffer.push({ receivedAtMs: nowMs, snapshot });

    const local = snapshot.brawlers.find((b) => b.slot === localSlot);
    if (!local) return;

    this.localSpeedMult =
      (local.flags & BrawlerStateFlags.SLOWED) !== 0 ? SLOW_SPEED_MULTIPLIER : 1;

    // Drop acknowledged inputs and replay unacknowledged inputs from authoritative state.
    const remaining: PendingInput[] = [];
    for (let i = 0; i < this.pendingInputs.length; i++) {
      const inp = this.pendingInputs.get(i);
      if (inp && inp.inputSeq > snapshot.lastProcessedInputSeq) {
        remaining.push(inp);
      }
    }
    this.pendingInputs.clear();

    const cfg = getBrawlerConfig(local.brawlerId);
    const moveSpeed = cfg.moveSpeed * this.roomSpeedMult * this.localSpeedMult;
    let rx = local.x;
    let ry = local.y;
    for (let i = 0; i < remaining.length; i++) {
      const inp = remaining[i];
      if (!inp) continue;
      this.pendingInputs.push(inp);
      const res = stepBrawlerMovement(
        { x: rx, y: ry },
        inp.moveX,
        inp.moveY,
        moveSpeed,
        inp.dt,
        tiles,
      );
      rx = res.x;
      ry = res.y;
    }

    if (!this.initializedPrediction) {
      this.prevPredictedX = rx;
      this.prevPredictedY = ry;
      this.predictedX = rx;
      this.predictedY = ry;
      this.initializedPrediction = true;
      return;
    }

    // Smoothly blend small reconciliation errors; snap large teleports/dashes.
    const errorDist = Math.hypot(rx - this.predictedX, ry - this.predictedY);
    if (errorDist > 90) {
      this.prevPredictedX = rx;
      this.prevPredictedY = ry;
      this.predictedX = rx;
      this.predictedY = ry;
    } else {
      const nextPredX = lerp(this.predictedX, rx, 0.35);
      const nextPredY = lerp(this.predictedY, ry, 0.35);
      this.prevPredictedX += nextPredX - this.predictedX;
      this.prevPredictedY += nextPredY - this.predictedY;
      this.predictedX = nextPredX;
      this.predictedY = nextPredY;
    }
  }

  predictLocalStep(
    inputSeq: number,
    moveX: number,
    moveY: number,
    brawlerId: number,
    tiles: Uint8Array,
    dt: number = SIM_DT,
  ): void {
    if (!this.initializedPrediction) return;
    const cfg = getBrawlerConfig(brawlerId);
    this.prevPredictedX = this.predictedX;
    this.prevPredictedY = this.predictedY;
    const res = stepBrawlerMovement(
      { x: this.predictedX, y: this.predictedY },
      moveX,
      moveY,
      cfg.moveSpeed * this.roomSpeedMult * this.localSpeedMult,
      dt,
      tiles,
    );
    this.predictedX = res.x;
    this.predictedY = res.y;
    this.pendingInputs.push({ inputSeq, moveX, moveY, dt });
  }

  sample(nowMs: number, localSlot: number, localAlpha = 1): SnapshotMessage | null {
    const latestEntry = this.buffer.latest();
    if (!latestEntry) return null;

    const renderTime = nowMs - this.interpolationDelayMs;
    const oldestEntry = this.buffer.get(0);
    let prev: TimedSnapshot = latestEntry;
    let next: TimedSnapshot = latestEntry;

    if (oldestEntry && renderTime <= oldestEntry.receivedAtMs) {
      prev = oldestEntry;
      next = oldestEntry;
    } else {
      for (let i = 0; i < this.buffer.length - 1; i++) {
        const a = this.buffer.get(i);
        const b = this.buffer.get(i + 1);
        if (!a || !b) continue;
        if (a.receivedAtMs <= renderTime && b.receivedAtMs >= renderTime) {
          prev = a;
          next = b;
          break;
        }
      }
    }

    const span = Math.max(1, next.receivedAtMs - prev.receivedAtMs);
    const t = prev === next ? 1 : Math.max(0, Math.min(1, (renderTime - prev.receivedAtMs) / span));
    const clampedLocalAlpha = Math.max(0, Math.min(1, localAlpha));

    const prevMap = new Map<number, SnapshotBrawler>();
    for (const b of prev.snapshot.brawlers) {
      prevMap.set(b.slot, b);
    }

    const brawlers = next.snapshot.brawlers.map((nb): SnapshotBrawler => {
      if (nb.slot === localSlot && this.initializedPrediction) {
        return {
          ...nb,
          x: lerp(this.prevPredictedX, this.predictedX, clampedLocalAlpha),
          y: lerp(this.prevPredictedY, this.predictedY, clampedLocalAlpha),
        };
      }
      const pb = prevMap.get(nb.slot);
      if (!pb) return nb;
      return {
        ...nb,
        x: lerp(pb.x, nb.x, t),
        y: lerp(pb.y, nb.y, t),
        aimAngle: lerpAngle(pb.aimAngle, nb.aimAngle, t),
      };
    });

    const projectiles = interpolateProjectiles(
      prev.snapshot.projectiles,
      next.snapshot.projectiles,
      t,
    );

    return {
      ...next.snapshot,
      poisonRadius: lerp(prev.snapshot.poisonRadius, next.snapshot.poisonRadius, t),
      brawlers,
      projectiles,
    };
  }

  reset(): void {
    this.buffer.clear();
    this.pendingInputs.clear();
    this.prevPredictedX = 0;
    this.prevPredictedY = 0;
    this.predictedX = 0;
    this.predictedY = 0;
    this.localSpeedMult = 1;
    this.initializedPrediction = false;
  }
}
