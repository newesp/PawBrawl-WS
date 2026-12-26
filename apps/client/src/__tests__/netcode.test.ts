import { describe, expect, it, vi } from 'vitest';
import { MatchSimulation, SIM_DT, createDefaultArena } from '@pawbrawl/core';
import {
  BrawlerStateFlags,
  MessageType,
  MoveSpeedMode,
  type SnapshotMessage,
} from '@pawbrawl/protocol';
import { FixedTimestepLoop } from '../engine/FixedTimestepLoop.js';
import {
  createBrawlerMotionState,
  findAutoAimTarget,
  findAutoAimTargetAngle,
  lerp,
  stepBrawlerVisualMotion,
} from '../engine/interpolation.js';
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
          reloadProgress: 0,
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
          reloadProgress: 0,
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

  it('SnapshotInterpolator sub-tick interpolates local prediction across render alpha and clamps early remote renderTime', () => {
    const interp = new SnapshotInterpolator(MoveSpeedMode.FAST);
    const tiles = createDefaultArena().tiles;

    const makeSnap = (
      tick: number,
      localX: number,
      remoteX: number,
      projX: number,
    ): SnapshotMessage => ({
      type: MessageType.SNAPSHOT,
      serverTick: tick,
      lastProcessedInputSeq: 0,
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
          reloadProgress: 0,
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
          reloadProgress: 0,
          superCharge: 0,
          powerCubes: 0,
          flags: BrawlerStateFlags.ALIVE,
        },
      ],
      projectiles: [
        {
          id: 7,
          ownerSlot: 1,
          brawlerId: 1,
          x: projX,
          y: 800,
          vx: 400,
          vy: 0,
          z: 0,
          flags: 0,
        },
      ],
      crates: [],
      cubes: [],
    });

    interp.pushSnapshot(makeSnap(1, 640, 900, 910), 0, tiles, 1000);
    interp.pushSnapshot(makeSnap(2, 640, 950, 960), 0, tiles, 1050);

    // When renderTime (970) is earlier than oldest snapshot (1000), stay clamped at oldest (900),
    // never jump forward to latest (950) only to snap backward later.
    const earlySample = interp.sample(1070, 0)!;
    expect(earlySample.brawlers.find((b) => b.slot === 1)!.x).toBeCloseTo(900, 3);

    // Midpoint sample should interpolate both remote brawler and projectile smoothly.
    const midSample = interp.sample(1125, 0)!;
    expect(midSample.brawlers.find((b) => b.slot === 1)!.x).toBeCloseTo(925, 3);
    expect(midSample.projectiles[0]!.x).toBeCloseTo(935, 3);

    // Local prediction advances one 50ms tick (280 px/s * 0.05s = 14px -> 654).
    // Sampling with render alpha should smoothly traverse 640 -> 647 -> 654 instead of jumping.
    interp.predictLocalStep(1, 1, 0, 0, tiles, 0.05);
    const atAlpha0 = interp.sample(1125, 0, 0)!.brawlers.find((b) => b.slot === 0)!;
    const atAlphaHalf = interp.sample(1125, 0, 0.5)!.brawlers.find((b) => b.slot === 0)!;
    const atAlpha1 = interp.sample(1125, 0, 1)!.brawlers.find((b) => b.slot === 0)!;
    expect(atAlpha0.x).toBeCloseTo(640, 3);
    expect(atAlphaHalf.x).toBeCloseTo(647, 3);
    expect(atAlpha1.x).toBeCloseTo(654, 3);
  });

  it('FixedTimestepLoop alpha interpolation yields smooth monotonic 60Hz displacement from 20Hz simulation', () => {
    const sim = new MatchSimulation([
      { slot: 0, brawlerId: 0, isBot: false, nickname: 'Hero' },
      { slot: 1, brawlerId: 1, isBot: true, nickname: 'Bot' },
    ]);
    const brawler = sim.findBrawler(0)!;
    let prevX = brawler.x;
    const renderedXs: number[] = [];

    const loop = new FixedTimestepLoop(
      SIM_DT,
      (dt) => {
        prevX = brawler.x;
        sim.submitInput(0, { moveX: 1, moveY: 0, aimAngle: 0, flags: 0, inputSeq: 1 });
        sim.step(dt);
      },
      (alpha) => {
        renderedXs.push(lerp(prevX, brawler.x, alpha));
      },
    );

    const frameDt = 1 / 60;
    for (let f = 0; f < 18; f++) {
      loop.advance(frameDt);
    }

    // After first simulation step (frame 3 onwards), every 60Hz render frame should advance
    // smoothly by ~3.73px (280 * 0.8 px/s / 60 Hz at default MEDIUM) with zero stall frames or jumps.
    const steadyDeltas: number[] = [];
    for (let i = 4; i < renderedXs.length; i++) {
      steadyDeltas.push(renderedXs[i]! - renderedXs[i - 1]!);
    }
    expect(steadyDeltas.length).toBeGreaterThan(10);
    for (const dx of steadyDeltas) {
      expect(dx).toBeGreaterThan(3.2);
      expect(dx).toBeLessThan(4.3);
    }
  });

  it('SnapshotInterpolator scales local prediction by moveSpeedMode (SLOW 0.6x, MEDIUM 0.8x, FAST 1.0x)', () => {
    const tiles = createDefaultArena().tiles;
    const snap: SnapshotMessage = {
      type: MessageType.SNAPSHOT,
      serverTick: 1,
      lastProcessedInputSeq: 0,
      poisonRadius: 1000,
      remainingSec: 80,
      aliveCount: 1,
      brawlers: [
        {
          slot: 0,
          brawlerId: 0,
          x: 640,
          y: 800,
          aimAngle: 0,
          hp: 3800,
          maxHp: 3800,
          ammo: 3,
          reloadProgress: 0,
          superCharge: 0,
          powerCubes: 0,
          flags: BrawlerStateFlags.ALIVE,
        },
      ],
      projectiles: [],
      crates: [],
      cubes: [],
    };

    const predictDx = (mode: (typeof MoveSpeedMode)[keyof typeof MoveSpeedMode]): number => {
      const interp = new SnapshotInterpolator(mode);
      interp.pushSnapshot(snap, 0, tiles, 1000);
      interp.predictLocalStep(1, 1, 0, 0, tiles, 0.05);
      return interp.sample(1100, 0, 1)!.brawlers[0]!.x - 640;
    };

    expect(predictDx(MoveSpeedMode.SLOW)).toBeCloseTo(14 * 0.6, 3);
    expect(predictDx(MoveSpeedMode.MEDIUM)).toBeCloseTo(14 * 0.8, 3);
    expect(predictDx(MoveSpeedMode.FAST)).toBeCloseTo(14 * 1.0, 3);
  });

  it('stepBrawlerVisualMotion keeps vertical bob smooth, damps to idle, and applies facing hysteresis', () => {
    const state = createBrawlerMotionState(500, 500, 0, 0);
    const frameDt = 1 / 60;
    let x = 500;
    let prevBob = 0;
    let maxBobDelta = 0;

    // Steady movement at 280 px/s over 60 frames (1 second).
    for (let f = 0; f < 60; f++) {
      x += 280 * frameDt;
      const pose = stepBrawlerVisualMotion(state, x, 500, 0, frameDt, false);
      maxBobDelta = Math.max(maxBobDelta, Math.abs(pose.bobY - prevBob));
      prevBob = pose.bobY;
      expect(pose.bobY).toBeGreaterThanOrEqual(0);
      expect(pose.bobY).toBeLessThanOrEqual(3.01);
    }
    expect(maxBobDelta).toBeLessThan(0.75);

    // Stopping decays bob smoothly instead of snapping to 0 on the very first idle frame.
    const firstIdle = stepBrawlerVisualMotion(state, x, 500, 0, frameDt, false);
    expect(Math.abs(firstIdle.bobY - prevBob)).toBeLessThan(0.75);

    let settled = firstIdle;
    for (let f = 0; f < 40; f++) {
      settled = stepBrawlerVisualMotion(state, x, 500, 0, frameDt, false);
    }
    expect(settled.bobY).toBeCloseTo(0, 2);

    // Aim jitter within ±0.1 rad around straight up (pi/2) must not flip facing.
    const facingStart = stepBrawlerVisualMotion(state, x, 500, 0, frameDt, false).facingSign;
    expect(facingStart).toBe(1);
    const nearUpLeft = stepBrawlerVisualMotion(state, x, 500, Math.PI / 2 + 0.08, frameDt, false);
    expect(nearUpLeft.facingSign).toBe(1);
    const clearLeft = stepBrawlerVisualMotion(state, x, 500, Math.PI, frameDt, false);
    expect(clearLeft.facingSign).toBe(-1);
  });

  it('findAutoAimTargetAngle locks nearest visible enemy first, then falls back to nearest crate', () => {
    const baseSnap: SnapshotMessage = {
      type: MessageType.SNAPSHOT,
      serverTick: 1,
      lastProcessedInputSeq: 1,
      poisonRadius: 1000,
      remainingSec: 80,
      aliveCount: 2,
      brawlers: [
        {
          slot: 0,
          brawlerId: 0,
          x: 800,
          y: 800,
          aimAngle: 0,
          hp: 3800,
          maxHp: 3800,
          ammo: 3,
          reloadProgress: 0,
          superCharge: 0,
          powerCubes: 0,
          flags: BrawlerStateFlags.ALIVE,
        },
        {
          slot: 1,
          brawlerId: 1,
          x: 800,
          y: 650,
          aimAngle: 0,
          hp: 5800,
          maxHp: 5800,
          ammo: 3,
          reloadProgress: 0,
          superCharge: 0,
          powerCubes: 0,
          flags: BrawlerStateFlags.ALIVE,
        },
      ],
      projectiles: [],
      crates: [{ id: 1, x: 920, y: 800, hp: 4200, maxHp: 4200 }],
      cubes: [],
    };

    // Enemy is directly above (800, 650) -> -PI/2 takes priority over crate to the right.
    expect(findAutoAimTargetAngle(baseSnap, 0)).toBeCloseTo(-Math.PI / 2, 3);
    const enemyTarget = findAutoAimTarget(baseSnap, 0);
    expect(enemyTarget).toBeDefined();
    expect(enemyTarget!.angle).toBeCloseTo(-Math.PI / 2, 3);
    // Distance is 150px, Jet Bunny attackRange is 390px -> 150 / 390.
    expect(enemyTarget!.rangeRatio).toBeCloseTo(150 / 390, 3);

    // Without enemies in range, locks onto crate directly to the right -> 0 rad.
    const crateOnlySnap: SnapshotMessage = {
      ...baseSnap,
      brawlers: [baseSnap.brawlers[0]!],
    };
    expect(findAutoAimTargetAngle(crateOnlySnap, 0)).toBeCloseTo(0, 3);
    const crateTarget = findAutoAimTarget(crateOnlySnap, 0);
    expect(crateTarget).toBeDefined();
    expect(crateTarget!.angle).toBeCloseTo(0, 3);
    expect(crateTarget!.rangeRatio).toBeCloseTo(120 / 390, 3);
  });
});
