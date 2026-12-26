import { describe, expect, it } from 'vitest';
import {
  AmmoReloadMode,
  InputFlags,
  MatchEventType,
  MoveSpeedMode,
  type MatchEventMessage,
} from '@pawbrawl/protocol';
import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  BRAWLER_CONFIGS,
  BotController,
  MAGAZINE_IDLE_RELOAD_DELAY_SEC,
  MATCH_DURATION_SEC,
  MAX_AMMO,
  MatchSimulation,
  POISON_START_SEC,
  POWER_CUBE_HP_BONUS,
  SIM_DT,
  TILE_SIZE,
  TileKind,
  getBrawlerConfig,
  getMagazineReloadDuration,
  getTileAtWorld,
  resolveLobbedDistance,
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
      expect(p0.ammo).toBeLessThan(MAX_AMMO);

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

    // Only one shot should fire: 6 - 1 + (0.4 / 0.9) ≈ 5.44 ammo. A stuck flag would fire twice (< 5).
    expect(human.ammo).toBeGreaterThan(MAX_AMMO - 1);
  });

  it('throws Astro Frog bombs to variable distances respecting minRangeRatio and AUTO_AIM', () => {
    const frogCfg = getBrawlerConfig(4);
    expect(resolveLobbedDistance(frogCfg, 0)).toBeCloseTo(frogCfg.attackRange * 0.2, 4);
    expect(resolveLobbedDistance(frogCfg, 1)).toBeCloseTo(frogCfg.attackRange, 4);

    const runThrow = (aimRangeRatio: number): number => {
      const sim = new MatchSimulation([
        { slot: 0, brawlerId: 4, isBot: false, nickname: 'Frog' },
        { slot: 1, brawlerId: 0, isBot: false, nickname: 'FarDummy' },
      ]);
      const frog = sim.findBrawler(0)!;
      const dummy = sim.findBrawler(1)!;
      frog.x = 500;
      frog.y = 800;
      dummy.x = 1400;
      dummy.y = 1400;

      sim.submitInput(0, {
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        aimRangeRatio,
        flags: InputFlags.FIRE,
        inputSeq: 1,
      });
      let lastX = frog.x;
      for (let t = 0; t < 25; t++) {
        sim.step(SIM_DT);
        const snap = sim.toSnapshotForViewer(0, 1);
        const proj = snap.projectiles[0];
        if (proj) {
          lastX = proj.x;
        }
      }
      return lastX - frog.x;
    };

    const shortThrow = runThrow(0.25);
    const clampedMinThrow = runThrow(0.05);
    const fullThrow = runThrow(1.0);
    expect(shortThrow).toBeLessThan(fullThrow * 0.5);
    expect(clampedMinThrow).toBeGreaterThanOrEqual(frogCfg.attackRange * 0.16);
    expect(fullThrow).toBeGreaterThan(frogCfg.attackRange * 0.8);

    // AUTO_AIM locks onto a nearby target's distance so lobbed bomb hits close enemy.
    const simAuto = new MatchSimulation([
      { slot: 0, brawlerId: 4, isBot: false, nickname: 'Frog' },
      { slot: 1, brawlerId: 1, isBot: false, nickname: 'CloseEnemy' },
    ]);
    const frog = simAuto.findBrawler(0)!;
    const enemy = simAuto.findBrawler(1)!;
    frog.x = 600;
    frog.y = 800;
    enemy.x = 760; // 160px away (~0.36 * 440)
    enemy.y = 800;
    const enemyStartHp = enemy.hp;

    simAuto.submitInput(0, {
      moveX: 0,
      moveY: 0,
      aimAngle: Math.PI, // pointing away; AUTO_AIM should snap to enemy
      aimRangeRatio: 1.0,
      flags: InputFlags.FIRE | InputFlags.AUTO_AIM,
      inputSeq: 1,
    });
    for (let t = 0; t < 20; t++) {
      simAuto.step(SIM_DT);
    }
    expect(enemy.hp).toBeLessThan(enemyStartHp);
  });

  it('reloads full magazine after depletion and emits AMMO_RELOADED in MAGAZINE mode', () => {
    const events: MatchEventMessage[] = [];
    const sim = new MatchSimulation(
      [
        { slot: 0, brawlerId: 0, isBot: false, nickname: 'Bunny' },
        { slot: 1, brawlerId: 1, isBot: false, nickname: 'Dummy' },
      ],
      {
        ammoReloadMode: AmmoReloadMode.MAGAZINE,
        onEvent: (ev) => events.push(ev),
      },
    );
    const bunny = sim.findBrawler(0)!;
    const reloadDuration = getMagazineReloadDuration(bunny.config);

    // Fire MAX_AMMO (6) shots spaced past fireCooldown (0.22s -> 5 ticks = 0.25s).
    for (let shot = 1; shot <= MAX_AMMO; shot++) {
      sim.submitInput(0, {
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        aimRangeRatio: 1,
        flags: InputFlags.FIRE,
        inputSeq: shot,
      });
      sim.step(SIM_DT);
      if (shot < MAX_AMMO) {
        for (let k = 0; k < 4; k++) sim.step(SIM_DT);
      }
    }

    expect(bunny.ammo).toBe(0);
    expect(bunny.reloadState.kind).toBe('reloading');
    const snapStart = sim.toSnapshotForViewer(0, MAX_AMMO);
    expect(snapStart.brawlers.find((b) => b.slot === 0)?.reloadProgress).toBeGreaterThan(0);

    // Mid-reload: ammo stays 0 while reloadProgress rises.
    const halfTicks = Math.floor((reloadDuration * 0.5) / SIM_DT);
    for (let i = 0; i < halfTicks; i++) sim.step(SIM_DT);
    expect(bunny.ammo).toBe(0);
    expect(bunny.reloadState.kind).toBe('reloading');

    // Finish reload: refills to MAX_AMMO all at once and emits AMMO_RELOADED.
    const remainingTicks = Math.ceil(reloadDuration / SIM_DT) + 2;
    for (let i = 0; i < remainingTicks; i++) sim.step(SIM_DT);
    expect(bunny.ammo).toBe(MAX_AMMO);
    expect(bunny.reloadState.kind).toBe('ready');
    expect(
      events.some((e) => e.eventType === MatchEventType.AMMO_RELOADED && e.sourceSlot === 0),
    ).toBe(true);
  });

  it('auto-reloads partial clip after idle delay in MAGAZINE mode', () => {
    const sim = new MatchSimulation(
      [
        { slot: 0, brawlerId: 0, isBot: false, nickname: 'Bunny' },
        { slot: 1, brawlerId: 1, isBot: false, nickname: 'Dummy' },
      ],
      { ammoReloadMode: AmmoReloadMode.MAGAZINE },
    );
    const bunny = sim.findBrawler(0)!;
    const reloadDuration = getMagazineReloadDuration(bunny.config);

    // Fire 1 shot -> MAX_AMMO - 1 ammo remaining, not yet reloading.
    sim.submitInput(0, {
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 1,
      flags: InputFlags.FIRE,
      inputSeq: 1,
    });
    sim.step(SIM_DT);
    expect(bunny.ammo).toBe(MAX_AMMO - 1);
    expect(bunny.reloadState.kind).toBe('ready');

    // Idle for MAGAZINE_IDLE_RELOAD_DELAY_SEC -> begins reloading.
    const idleTicks = Math.ceil(MAGAZINE_IDLE_RELOAD_DELAY_SEC / SIM_DT);
    for (let i = 0; i < idleTicks; i++) sim.step(SIM_DT);
    expect(bunny.reloadState.kind).toBe('reloading');

    // Complete reload -> refills to MAX_AMMO.
    const reloadTicks = Math.ceil(reloadDuration / SIM_DT) + 1;
    for (let i = 0; i < reloadTicks; i++) sim.step(SIM_DT);
    expect(bunny.ammo).toBe(MAX_AMMO);
    expect(bunny.reloadState.kind).toBe('ready');
  });

  it('supports manual RELOAD and fire-to-cancel with remaining ammo in MAGAZINE mode', () => {
    const sim = new MatchSimulation(
      [
        { slot: 0, brawlerId: 0, isBot: false, nickname: 'Bunny' },
        { slot: 1, brawlerId: 1, isBot: false, nickname: 'Dummy' },
      ],
      { ammoReloadMode: AmmoReloadMode.MAGAZINE },
    );
    const bunny = sim.findBrawler(0)!;

    // Fire 1 shot -> MAX_AMMO - 1 ammo left.
    sim.submitInput(0, {
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 1,
      flags: InputFlags.FIRE,
      inputSeq: 1,
    });
    sim.step(SIM_DT);
    expect(bunny.ammo).toBe(MAX_AMMO - 1);

    // Advance past fireCooldown, then press RELOAD -> starts reloading immediately.
    for (let i = 0; i < 5; i++) sim.step(SIM_DT);
    sim.submitInput(0, {
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 1,
      flags: InputFlags.RELOAD,
      inputSeq: 2,
    });
    sim.step(SIM_DT);
    expect(bunny.reloadState.kind).toBe('reloading');

    // Advance a couple ticks mid-reload, then press FIRE -> cancels reload and fires immediately!
    sim.step(SIM_DT);
    sim.step(SIM_DT);
    expect(bunny.reloadState.kind).toBe('reloading');
    sim.submitInput(0, {
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 1,
      flags: InputFlags.FIRE,
      inputSeq: 3,
    });
    sim.step(SIM_DT);
    expect(bunny.reloadState.kind).toBe('ready');
    expect(bunny.ammo).toBe(MAX_AMMO - 2);
  });

  it('scales Brawler movement speed by moveSpeedMode (default MEDIUM 0.8x, SLOW 0.6x, FAST 1.0x)', () => {
    const moveOneTick = (
      moveSpeedMode?: (typeof MoveSpeedMode)[keyof typeof MoveSpeedMode],
    ): {
      dx: number;
      mode: (typeof MoveSpeedMode)[keyof typeof MoveSpeedMode];
    } => {
      const sim = new MatchSimulation(
        [
          { slot: 0, brawlerId: 0, isBot: false, nickname: 'Bunny' },
          { slot: 1, brawlerId: 1, isBot: false, nickname: 'Dummy' },
        ],
        moveSpeedMode === undefined ? {} : { moveSpeedMode },
      );
      const bunny = sim.findBrawler(0)!;
      bunny.x = 800;
      bunny.y = 800;
      sim.submitInput(0, {
        moveX: 1,
        moveY: 0,
        aimAngle: 0,
        flags: 0,
        inputSeq: 1,
      });
      sim.step(SIM_DT);
      return { dx: bunny.x - 800, mode: sim.moveSpeedMode };
    };

    const baseStep = getBrawlerConfig(0).moveSpeed * SIM_DT; // 280 * 0.05 = 14
    const defaultRun = moveOneTick();
    const slowRun = moveOneTick(MoveSpeedMode.SLOW);
    const mediumRun = moveOneTick(MoveSpeedMode.MEDIUM);
    const fastRun = moveOneTick(MoveSpeedMode.FAST);

    expect(defaultRun.mode).toBe(MoveSpeedMode.MEDIUM);
    expect(defaultRun.dx).toBeCloseTo(baseStep * 0.8, 5);
    expect(slowRun.dx).toBeCloseTo(baseStep * 0.6, 5);
    expect(mediumRun.dx).toBeCloseTo(baseStep * 0.8, 5);
    expect(fastRun.dx).toBeCloseTo(baseStep * 1.0, 5);
  });
});
