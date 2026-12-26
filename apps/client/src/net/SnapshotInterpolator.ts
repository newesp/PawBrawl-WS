import { RingBuffer, SIM_DT, getBrawlerConfig, stepBrawlerMovement } from '@pawbrawl/core';
import type { SnapshotBrawler, SnapshotMessage } from '@pawbrawl/protocol';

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

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

/**
 * Provides smooth 100ms RingBuffer entity interpolation for remote entities
 * and Client-Side Prediction + Server Reconciliation for the local Brawler.
 */
export class SnapshotInterpolator {
  private readonly buffer = new RingBuffer<TimedSnapshot>(20);
  private readonly pendingInputs = new RingBuffer<PendingInput>(64);
  private readonly interpolationDelayMs = 100;

  private predictedX = 0;
  private predictedY = 0;
  private initializedPrediction = false;

  pushSnapshot(
    snapshot: SnapshotMessage,
    localSlot: number,
    tiles: Uint8Array,
    nowMs: number,
  ): void {
    this.buffer.push({ receivedAtMs: nowMs, snapshot });

    const local = snapshot.brawlers.find((b) => b.slot === localSlot);
    if (!local) return;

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
        cfg.moveSpeed,
        inp.dt,
        tiles,
      );
      rx = res.x;
      ry = res.y;
    }

    if (!this.initializedPrediction) {
      this.predictedX = rx;
      this.predictedY = ry;
      this.initializedPrediction = true;
      return;
    }

    // Smoothly blend small reconciliation errors; snap large teleports/dashes.
    const errorDist = Math.hypot(rx - this.predictedX, ry - this.predictedY);
    if (errorDist > 90) {
      this.predictedX = rx;
      this.predictedY = ry;
    } else {
      this.predictedX = lerp(this.predictedX, rx, 0.35);
      this.predictedY = lerp(this.predictedY, ry, 0.35);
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
    const res = stepBrawlerMovement(
      { x: this.predictedX, y: this.predictedY },
      moveX,
      moveY,
      cfg.moveSpeed,
      dt,
      tiles,
    );
    this.predictedX = res.x;
    this.predictedY = res.y;
    this.pendingInputs.push({ inputSeq, moveX, moveY, dt });
  }

  sample(nowMs: number, localSlot: number): SnapshotMessage | null {
    const latestEntry = this.buffer.latest();
    if (!latestEntry) return null;

    const renderTime = nowMs - this.interpolationDelayMs;
    let prev: TimedSnapshot = latestEntry;
    let next: TimedSnapshot = latestEntry;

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

    const span = Math.max(1, next.receivedAtMs - prev.receivedAtMs);
    const t = prev === next ? 1 : Math.max(0, Math.min(1, (renderTime - prev.receivedAtMs) / span));

    const prevMap = new Map<number, SnapshotBrawler>();
    for (const b of prev.snapshot.brawlers) {
      prevMap.set(b.slot, b);
    }

    const brawlers = next.snapshot.brawlers.map((nb): SnapshotBrawler => {
      if (nb.slot === localSlot && this.initializedPrediction) {
        return {
          ...nb,
          x: this.predictedX,
          y: this.predictedY,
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

    return {
      ...next.snapshot,
      poisonRadius: lerp(prev.snapshot.poisonRadius, next.snapshot.poisonRadius, t),
      brawlers,
    };
  }

  reset(): void {
    this.buffer.clear();
    this.pendingInputs.clear();
    this.initializedPrediction = false;
  }
}
