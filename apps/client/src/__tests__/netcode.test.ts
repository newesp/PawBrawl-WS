import { describe, expect, it, vi } from 'vitest';
import { createDefaultArena } from '@pawbrawl/core';
import { BrawlerStateFlags, MessageType, type SnapshotMessage } from '@pawbrawl/protocol';
import { FixedTimestepLoop } from '../engine/FixedTimestepLoop.js';
import { SnapshotInterpolator } from '../net/SnapshotInterpolator.js';

describe('@pawbrawl/client engine & netcode', () => {
  it('FixedTimestepLoop clamps huge frame deltas to prevent catch-up spirals', () => {
    const fixed = vi.fn();
    const render = vi.fn();
    const loop = new FixedTimestepLoop(0.05, fixed, render, 0.1);

    const steps = loop.advance(5.0); // simulated 5-second tab suspension
    expect(steps).toBe(2); // clamped to 0.1s -> exactly 2 steps of 0.05s
    expect(fixed).toHaveBeenCalledTimes(2);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('SnapshotInterpolator interpolates remote brawlers and reconciles local prediction', () => {
    const interp = new SnapshotInterpolator();
    const tiles = createDefaultArena().tiles;

    const makeSnap = (
      tick: number,
      ackSeq: number,
      localX: number,
      remoteX: number,
    ): SnapshotMessage => ({
      type: MessageType.SNAPSHOT,
      serverTick: tick,
      lastProcessedInputSeq: ackSeq,
      poisonRadius: 1000,
      remainingSec: 80,
      aliveCount: 2,
      brawlers: [
        {
          slot: 0,
          brawlerId: 0,
          x: localX,
          y: 800,
          aimAngle: 0,
          hp: 3800,
          maxHp: 3800,
          ammo: 3,
          superCharge: 0,
          powerCubes: 0,
          flags: BrawlerStateFlags.ALIVE,
        },
        {
          slot: 1,
          brawlerId: 1,
          x: remoteX,
          y: 800,
          aimAngle: 0,
          hp: 5800,
          maxHp: 5800,
          ammo: 3,
          superCharge: 0,
          powerCubes: 0,
          flags: BrawlerStateFlags.ALIVE,
        },
      ],
      projectiles: [],
      crates: [],
      cubes: [],
    });

    interp.pushSnapshot(makeSnap(1, 0, 500, 900), 0, tiles, 1000);
    interp.pushSnapshot(makeSnap(2, 0, 500, 1000), 0, tiles, 1100);

    // Sample halfway between t=1000 and t=1100 (delay = 100ms -> renderTime = 1050).
    const sampled = interp.sample(1150, 0);
    expect(sampled).not.toBeNull();
    const remote = sampled!.brawlers.find((b) => b.slot === 1)!;
    expect(remote.x).toBeCloseTo(950, 0);

    // Predict local move right -> local position advances immediately before server ack.
    interp.predictLocalStep(1, 1, 0, 0, tiles, 0.05);
    const afterPredict = interp.sample(1150, 0)!;
    const localAfter = afterPredict.brawlers.find((b) => b.slot === 0)!;
    expect(localAfter.x).toBeGreaterThan(500);
  });
});
