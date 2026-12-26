import { describe, expect, it } from 'vitest';
import { InputFlags } from '@pawbrawl/protocol';
import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  BRAWLER_CONFIGS,
  BotController,
  MATCH_DURATION_SEC,
  MatchSimulation,
  POISON_START_SEC,
  POWER_CUBE_HP_BONUS,
  SIM_DT,
  TILE_SIZE,
  TileKind,
  getTileAtWorld,
  tileIndex,
} from '../index.js';

describe('@pawbrawl/core MatchSimulation', () => {
  it('supports all 6 Brawler primary attacks and Supers', () => {
    for (const cfg of BRAWLER_CONFIGS) {
      const sim = new MatchSimulation([
        { slot: 0, brawlerId: cfg.id, isBot: false, nickname: cfg.displayName },
        { slot: 1, brawlerId: 0, isBot: false, nickname: 'Target' },
      ]);
      const p0 = sim.findBrawler(0)!;
      const p1 = sim.findBrawler(1)!;
      p0.x = 700;
      p0.y = 800;
      p1.x = 1100;
      p1.y = 800;
      p0.superCharge = 100;

      // Primary fire consumes 1 Ammo.
      sim.submitInput(0, { moveX: 0, moveY: 0, aimAngle: 0, flags: InputFlags.FIRE, inputSeq: 1 });
      sim.step(SIM_DT);
      expect(p0.ammo).toBeLessThan(3);

      // Super consumes 100% Super charge.
      sim.submitInput(0, { moveX: 0, moveY: 0, aimAngle: 0, flags: InputFlags.SUPER, inputSeq: 2 });
      sim.step(SIM_DT);
      expect(p0.superCharge).toBe(0);
    }
  });

  it('culls hidden brawlers inside Bush from distant enemy snapshots', () => {
    const sim = new MatchSimulation([
      { slot: 0, brawlerId: 0, isBot: false, nickname: 'Hunter' },
      { slot: 1, brawlerId: 1, isBot: false, nickname: 'Camper' },
    ]);
    const hunter = sim.findBrawler(0)!;
    const camper = sim.findBrawler(1)!;

    // Place camper in a bush tile (col 4, row 4 -> 180, 180) and hunter far away.
    camper.x = 4 * TILE_SIZE + 20;
    camper.y = 4 * TILE_SIZE + 20;
    hunter.x = 1200;
    hunter.y = 1200;
    sim.step(SIM_DT);

    expect(getTileAtWorld(sim.tiles, camper.x, camper.y)).toBe(TileKind.BUSH);
    expect(sim.toSnapshotForViewer(0, 0).brawlers.map((b) => b.slot)).toEqual([0]);

    // Move hunter close (< 150) -> camper becomes visible.
    hunter.x = camper.x + 100;
    hunter.y = camper.y;
    expect(sim.toSnapshotForViewer(0, 0).brawlers.map((b) => b.slot)).toEqual([0, 1]);

    // Move hunter away, camper fires -> camper reveals for 1.2s.
    hunter.x = 1200;
    hunter.y = 1200;
    sim.submitInput(1, { moveX: 0, moveY: 0, aimAngle: 0, flags: InputFlags.FIRE, inputSeq: 1 });
    sim.step(SIM_DT);
    expect(sim.toSnapshotForViewer(0, 0).brawlers.map((b) => b.slot)).toEqual([0, 1]);
  });

  it('allows Rocket Bear Super to destroy destructible brick walls but not solid walls', () => {
    const sim = new MatchSimulation([
      { slot: 0, brawlerId: 1, isBot: false, nickname: 'Bear' },
      { slot: 1, brawlerId: 0, isBot: false, nickname: 'Dummy' },
    ]);
    const destructibleIdx = tileIndex(14, 11);
    const solidBorderIdx = tileIndex(0, 0);
    expect(sim.tiles[destructibleIdx]).toBe(TileKind.DESTRUCTIBLE_WALL);

    sim.destroyDestructibleWallsInRadius(14 * TILE_SIZE + 20, 11 * TILE_SIZE + 20, 60);
    expect(sim.tiles[destructibleIdx]).toBe(TileKind.EMPTY);

    sim.destroyDestructibleWallsInRadius(20, 20, 80);
    expect(sim.tiles[solidBorderIdx]).toBe(TileKind.SOLID_WALL);
  });

  it('breaks Power Crates, drops Power Cubes, and scales stats on pickup', () => {
    const sim = new MatchSimulation([
      { slot: 0, brawlerId: 1, isBot: false, nickname: 'Bear' },
      { slot: 1, brawlerId: 0, isBot: false, nickname: 'Dummy' },
    ]);
    const bear = sim.findBrawler(0)!;
    const baseHp = bear.maxHp;
    const crate = sim.crates[0]!;
    bear.x = crate.x - 100;
    bear.y = crate.y;
    crate.hp = 500;

    sim.submitInput(0, { moveX: 0, moveY: 0, aimAngle: 0, flags: InputFlags.FIRE, inputSeq: 1 });
    for (let i = 0; i < 10; i++) {
      sim.step(SIM_DT);
    }

    expect(crate.alive).toBe(false);
    expect(sim.cubes.length).toBeGreaterThanOrEqual(1);

    // Walk onto the dropped cube.
    const cube = sim.cubes[0]!;
    bear.x = cube.x;
    bear.y = cube.y;
    sim.step(SIM_DT);
    expect(bear.powerCubes).toBe(1);
    expect(bear.maxHp).toBe(baseHp + POWER_CUBE_HP_BONUS);
  });

  it('shrinks Poison Cloud and damages brawlers outside it', () => {
    const sim = new MatchSimulation([
      { slot: 0, brawlerId: 0, isBot: false, nickname: 'Outer' },
      { slot: 1, brawlerId: 1, isBot: false, nickname: 'Center' },
    ]);
    const outer = sim.findBrawler(0)!;
    const center = sim.findBrawler(1)!;
    outer.x = 120;
    outer.y = 120;
    center.x = ARENA_CENTER_X;
    center.y = ARENA_CENTER_Y;
    const startHp = outer.hp;

    // Advance past POISON_START_SEC until radius shrinks inside (120, 120).
    const ticks = Math.ceil((POISON_START_SEC + 25) / SIM_DT);
    for (let i = 0; i < ticks; i++) {
      sim.step(SIM_DT);
    }

    expect(sim.currentPoisonRadius).toBeLessThan(1150);
    expect(outer.hp).toBeLessThan(startHp);
    expect(center.hp).toBe(center.maxHp);
  });

  it('produces identical deterministic state across two runs with the same seed', () => {
    const run = (): string => {
      const sim = new MatchSimulation(
        Array.from({ length: 6 }, (_, i) => ({
          slot: i,
          brawlerId: i as 0 | 1 | 2 | 3 | 4 | 5,
          isBot: true,
          nickname: `Bot-${i}`,
        })),
        { seed: 424242 },
      );
      const bots = sim.brawlers.map((b) => new BotController(sim, b, 100 + b.slot));
      for (let t = 0; t < 200; t++) {
        for (const bot of bots) {
          sim.submitInput(bot.slot, bot.update(SIM_DT));
        }
        sim.step(SIM_DT);
      }
      return JSON.stringify(
        sim.brawlers.map((b) => [
          b.slot,
          Math.round(b.x * 10),
          Math.round(b.y * 10),
          Math.round(b.hp),
          b.alive,
        ]),
      );
    };

    expect(run()).toBe(run());
  });

  it('ends match when time limit expires', () => {
    const sim = new MatchSimulation([
      { slot: 0, brawlerId: 0, isBot: false, nickname: 'A' },
      { slot: 1, brawlerId: 1, isBot: false, nickname: 'B' },
    ]);
    sim.findBrawler(0)!.x = ARENA_CENTER_X - 40;
    sim.findBrawler(0)!.y = ARENA_CENTER_Y;
    sim.findBrawler(1)!.x = ARENA_CENTER_X + 40;
    sim.findBrawler(1)!.y = ARENA_CENTER_Y;

    const totalTicks = Math.ceil(MATCH_DURATION_SEC / SIM_DT) + 5;
    for (let i = 0; i < totalTicks && !sim.isEnded; i++) {
      sim.step(SIM_DT);
    }
    expect(sim.isEnded).toBe(true);
    expect(sim.getRankings()).toHaveLength(2);
  });

  it('clears one-shot FIRE flags after simulating a tick for human players too', () => {
    const sim = new MatchSimulation([
      { slot: 0, brawlerId: 0, isBot: false, nickname: 'Human' },
      { slot: 1, brawlerId: 1, isBot: true, nickname: 'Target' },
    ]);
    const human = sim.findBrawler(0)!;
    human.x = 600;
    human.y = 800;

    // Submit a single FIRE tap and advance 8 ticks (0.4s > 0.22s fireCooldown) with no new input.
    sim.submitInput(0, { moveX: 0, moveY: 0, aimAngle: 0, flags: InputFlags.FIRE, inputSeq: 1 });
    for (let i = 0; i < 8; i++) {
      sim.step(SIM_DT);
    }

    // Only one shot should fire: 3 - 1 + (0.4 / 0.9) ≈ 2.44 ammo. A stuck flag would fire twice (< 2).
    expect(human.ammo).toBeGreaterThan(2);
  });
});
