import {
  AmmoReloadMode,
  type AmmoReloadModeValue,
  BrawlerStateFlags,
  DEFAULT_MOVE_SPEED_MODE,
  InputFlags,
  MAX_AMMO,
  MatchEventType,
  MessageType,
  type MoveSpeedModeValue,
  ProjectileFlags,
  getMoveSpeedMultiplier,
  type MatchEventMessage,
  type MatchRankingEntry,
  type SnapshotBrawler,
  type SnapshotCrate,
  type SnapshotCube,
  type SnapshotMessage,
  type SnapshotProjectile,
} from '@pawbrawl/protocol';
import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_SIZE,
  type ArenaData,
  BRAWLER_RADIUS,
  CRATE_RADIUS,
  CUBE_RADIUS,
  GRID_COLS,
  GRID_ROWS,
  TILE_SIZE,
  TileKind,
  createDefaultArena,
  getTileAtWorld,
  isWallTile,
  resolveCircleArenaCollision,
  tileIndex,
} from '../domain/arena.js';
import {
  type BrawlerConfig,
  type BrawlerId,
  MAGAZINE_IDLE_RELOAD_DELAY_SEC,
  type ProjectileSpawnSpec,
  getBrawlerConfig,
  getBrawlerStrategy,
  getMagazineReloadDuration,
} from '../domain/brawlers.js';
import { ObjectPool } from '../engine/ObjectPool.js';
import { QuadTree, type SpatialItem } from '../engine/QuadTree.js';
import { SeededRng } from '../engine/SeededRng.js';
import { stepBrawlerMovement } from './movement.js';

export const SIM_TICK_RATE = 20;
export const SIM_DT = 1 / SIM_TICK_RATE; // 0.05s
export const MAX_PLAYERS = 6;
export const MATCH_DURATION_SEC = 90;
export { MAX_AMMO } from '@pawbrawl/protocol';
export const POWER_CRATE_MAX_HP = 4200;
export const POWER_CUBE_HP_BONUS = 400;
export const POWER_CUBE_DMG_MULT = 0.1;
export const BUSH_REVEAL_DISTANCE = 150;
export const BUSH_REVEAL_DURATION_SEC = 1.2;
export const POISON_START_SEC = 15;
export const POISON_START_RADIUS = 1150;
export const POISON_MIN_RADIUS = 120;
export const POISON_DPS = 450;
export const REGEN_DELAY_SEC = 3;
export const REGEN_FRACTION_PER_SEC = 0.12;
export const SLOW_SPEED_MULTIPLIER = 0.65;
export const SHIELD_DAMAGE_REDUCTION = 0.45;
export const SHIELD_REFLECT_RATIO = 0.35;

export interface ParticipantSpec {
  readonly slot: number;
  readonly brawlerId: BrawlerId;
  readonly isBot: boolean;
  readonly nickname: string;
}

export type AmmoReloadState =
  | { readonly kind: 'ready' }
  | { readonly kind: 'reloading'; elapsedSec: number; readonly durationSec: number };

export interface BrawlerEntity {
  slot: number;
  brawlerId: BrawlerId;
  config: BrawlerConfig;
  nickname: string;
  isBot: boolean;
  alive: boolean;
  x: number;
  y: number;
  aimAngle: number;
  aimRangeRatio: number;
  hp: number;
  maxHp: number;
  ammo: number;
  reloadState: AmmoReloadState;
  timeSinceLastFireSec: number;
  superCharge: number;
  powerCubes: number;
  kills: number;
  damageDealt: number;
  eliminationOrder: number; // 0 while alive; higher = survived longer
  inBush: boolean;
  revealTimer: number;
  lastCombatTimer: number;
  hitFlashTimer: number;
  slowTimer: number;
  shieldTimer: number;
  dashTimer: number;
  dashAngle: number;
  dashSpeed: number;
  dashDamage: number;
  dashHitMask: number;
  fireCooldown: number;
  lastInput: PlayerInputState;
  lastProcessedInputSeq: number;
}

export interface PlayerInputState {
  moveX: number;
  moveY: number;
  aimAngle: number;
  aimRangeRatio?: number;
  flags: number;
  inputSeq: number;
}

interface PooledProjectile {
  id: number;
  ownerSlot: number;
  brawlerId: BrawlerId;
  x: number;
  y: number;
  startX: number;
  startY: number;
  vx: number;
  vy: number;
  z: number;
  damage: number;
  radius: number;
  maxRange: number;
  distanceTraveled: number;
  elapsedSec: number;
  flightDurationSec: number;
  isSuper: boolean;
  isPiercing: boolean;
  isLobbed: boolean;
  splashRadius: number;
  breaksWalls: boolean;
  slowDurationSec: number;
  hitMask: number; // bitmask of hit brawler slots for piercing projectiles
  targetX: number;
  targetY: number;
}

export interface CrateEntity {
  id: number;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  alive: boolean;
}

export interface CubeEntity {
  id: number;
  x: number;
  y: number;
  alive: boolean;
}

interface TargetSpatialItem extends SpatialItem {
  readonly kind: 'brawler' | 'crate';
  readonly slotOrId: number;
}

export interface MatchSimulationOptions {
  readonly seed?: number;
  readonly arena?: ArenaData;
  readonly ammoReloadMode?: AmmoReloadModeValue;
  readonly moveSpeedMode?: MoveSpeedModeValue;
  readonly onEvent?: (event: MatchEventMessage) => void;
}

function resetProjectile(p: PooledProjectile): void {
  p.id = 0;
  p.ownerSlot = 0;
  p.brawlerId = 0;
  p.x = 0;
  p.y = 0;
  p.startX = 0;
  p.startY = 0;
  p.vx = 0;
  p.vy = 0;
  p.z = 0;
  p.damage = 0;
  p.radius = 0;
  p.maxRange = 0;
  p.distanceTraveled = 0;
  p.elapsedSec = 0;
  p.flightDurationSec = 0;
  p.isSuper = false;
  p.isPiercing = false;
  p.isLobbed = false;
  p.splashRadius = 0;
  p.breaksWalls = false;
  p.slowDurationSec = 0;
  p.hitMask = 0;
  p.targetX = 0;
  p.targetY = 0;
}

/**
 * Authoritative deterministic game simulation shared by the Node WebSocket
 * server and client offline practice mode. Zero DOM / PixiJS / Node dependencies.
 */
export class MatchSimulation {
  readonly arena: ArenaData;
  readonly ammoReloadMode: AmmoReloadModeValue;
  readonly moveSpeedMode: MoveSpeedModeValue;
  readonly tiles: Uint8Array;
  readonly brawlers: BrawlerEntity[] = [];
  readonly crates: CrateEntity[] = [];
  readonly cubes: CubeEntity[] = [];

  private readonly rng: SeededRng;
  private readonly projectilePool: ObjectPool<PooledProjectile>;
  private readonly activeProjectiles: PooledProjectile[] = [];
  private readonly spatialTree: QuadTree<TargetSpatialItem>;
  private readonly queryBuffer: TargetSpatialItem[] = [];
  private readonly onEvent: ((event: MatchEventMessage) => void) | undefined;

  private tickCount = 0;
  private elapsedSec = 0;
  private poisonRadius = POISON_START_RADIUS;
  private eliminationSeq = 0;
  private nextProjectileId = 1;
  private nextCubeId = 1;
  private ended = false;
  private poisonDamageTimer = 0;

  constructor(participants: readonly ParticipantSpec[], options: MatchSimulationOptions = {}) {
    this.arena = options.arena ?? createDefaultArena();
    this.ammoReloadMode = options.ammoReloadMode ?? AmmoReloadMode.PER_SLOT;
    this.moveSpeedMode = options.moveSpeedMode ?? DEFAULT_MOVE_SPEED_MODE;
    this.tiles = this.arena.tiles.slice();
    this.rng = new SeededRng(options.seed ?? 20261226);
    this.onEvent = options.onEvent;
    this.projectilePool = new ObjectPool<PooledProjectile>(
      () => ({
        id: 0,
        ownerSlot: 0,
        brawlerId: 0,
        x: 0,
        y: 0,
        startX: 0,
        startY: 0,
        vx: 0,
        vy: 0,
        z: 0,
        damage: 0,
        radius: 0,
        maxRange: 0,
        distanceTraveled: 0,
        elapsedSec: 0,
        flightDurationSec: 0,
        isSuper: false,
        isPiercing: false,
        isLobbed: false,
        splashRadius: 0,
        breaksWalls: false,
        slowDurationSec: 0,
        hitMask: 0,
        targetX: 0,
        targetY: 0,
      }),
      resetProjectile,
      32,
      192,
    );
    this.spatialTree = new QuadTree<TargetSpatialItem>(
      { x: 0, y: 0, w: ARENA_SIZE, h: ARENA_SIZE },
      6,
      5,
    );

    for (let i = 0; i < participants.length; i++) {
      const spec = participants[i];
      if (!spec) continue;
      const cfg = getBrawlerConfig(spec.brawlerId);
      const spawn = this.arena.spawns[i % this.arena.spawns.length] ?? {
        x: ARENA_CENTER_X,
        y: ARENA_CENTER_Y,
      };
      this.brawlers.push({
        slot: spec.slot,
        brawlerId: cfg.id,
        config: cfg,
        nickname: spec.nickname,
        isBot: spec.isBot,
        alive: true,
        x: spawn.x,
        y: spawn.y,
        aimAngle: Math.atan2(ARENA_CENTER_Y - spawn.y, ARENA_CENTER_X - spawn.x),
        aimRangeRatio: 1,
        hp: cfg.maxHp,
        maxHp: cfg.maxHp,
        ammo: MAX_AMMO,
        reloadState: { kind: 'ready' },
        timeSinceLastFireSec: 0,
        superCharge: 0,
        powerCubes: 0,
        kills: 0,
        damageDealt: 0,
        eliminationOrder: 0,
        inBush: getTileAtWorld(this.tiles, spawn.x, spawn.y) === TileKind.BUSH,
        revealTimer: 0,
        lastCombatTimer: REGEN_DELAY_SEC,
        hitFlashTimer: 0,
        slowTimer: 0,
        shieldTimer: 0,
        dashTimer: 0,
        dashAngle: 0,
        dashSpeed: 0,
        dashDamage: 0,
        dashHitMask: 0,
        fireCooldown: 0,
        lastInput: { moveX: 0, moveY: 0, aimAngle: 0, aimRangeRatio: 1, flags: 0, inputSeq: 0 },
        lastProcessedInputSeq: 0,
      });
    }

    for (let i = 0; i < this.arena.crateSpawns.length; i++) {
      const pos = this.arena.crateSpawns[i];
      if (!pos) continue;
      this.crates.push({
        id: i + 1,
        x: pos.x,
        y: pos.y,
        hp: POWER_CRATE_MAX_HP,
        maxHp: POWER_CRATE_MAX_HP,
        alive: true,
      });
    }
  }

  get serverTick(): number {
    return this.tickCount;
  }

  get timeSec(): number {
    return this.elapsedSec;
  }

  get currentPoisonRadius(): number {
    return this.poisonRadius;
  }

  get remainingSec(): number {
    return Math.max(0, MATCH_DURATION_SEC - this.elapsedSec);
  }

  get isEnded(): boolean {
    return this.ended;
  }

  get aliveCount(): number {
    let count = 0;
    for (let i = 0; i < this.brawlers.length; i++) {
      if (this.brawlers[i]?.alive) count += 1;
    }
    return count;
  }

  get projectileCount(): number {
    return this.activeProjectiles.length;
  }

  get pooledProjectileCount(): number {
    return this.projectilePool.pooledCount;
  }

  setBotControl(slot: number, isBot: boolean): void {
    const b = this.findBrawler(slot);
    if (b) {
      b.isBot = isBot;
    }
  }

  submitInput(slot: number, input: PlayerInputState): void {
    const b = this.findBrawler(slot);
    if (!b || !b.alive) return;
    const rawRangeRatio = input.aimRangeRatio;
    const aimRangeRatio =
      rawRangeRatio !== undefined && Number.isFinite(rawRangeRatio)
        ? Math.max(0, Math.min(1, rawRangeRatio))
        : 1;
    b.lastInput = {
      moveX: Math.max(-1, Math.min(1, input.moveX)),
      moveY: Math.max(-1, Math.min(1, input.moveY)),
      aimAngle: input.aimAngle,
      aimRangeRatio,
      flags: input.flags,
      inputSeq: input.inputSeq,
    };
    if (input.inputSeq > b.lastProcessedInputSeq) {
      b.lastProcessedInputSeq = input.inputSeq;
    }
  }

  findBrawler(slot: number): BrawlerEntity | undefined {
    for (let i = 0; i < this.brawlers.length; i++) {
      const b = this.brawlers[i];
      if (b && b.slot === slot) return b;
    }
    return undefined;
  }

  step(dt: number = SIM_DT): void {
    if (this.ended) return;

    this.tickCount += 1;
    this.elapsedSec += dt;

    this.updatePoisonCloud(dt);
    this.updateBrawlers(dt);
    this.rebuildSpatialTree();
    this.updateProjectiles(dt);
    this.updateCubePickups();
    this.checkMatchEnd();
  }

  isBrawlerVisibleTo(viewerSlot: number, target: BrawlerEntity): boolean {
    if (!target.alive) return false;
    if (target.slot === viewerSlot) return true;
    if (!target.inBush || target.revealTimer > 0) return true;

    const viewer = this.findBrawler(viewerSlot);
    if (!viewer || !viewer.alive) {
      // Spectators see everyone clearly so viewing remains engaging.
      return true;
    }

    const dx = viewer.x - target.x;
    const dy = viewer.y - target.y;
    return dx * dx + dy * dy <= BUSH_REVEAL_DISTANCE * BUSH_REVEAL_DISTANCE;
  }

  toSnapshotForViewer(viewerSlot: number, lastProcessedInputSeq: number): SnapshotMessage {
    const brawlers: SnapshotBrawler[] = [];
    for (let i = 0; i < this.brawlers.length; i++) {
      const b = this.brawlers[i];
      if (!b || !b.alive) continue;
      if (!this.isBrawlerVisibleTo(viewerSlot, b)) continue;
      let flags = BrawlerStateFlags.ALIVE;
      if (b.inBush) flags |= BrawlerStateFlags.IN_BUSH;
      if (b.isBot) flags |= BrawlerStateFlags.IS_BOT;
      if (b.shieldTimer > 0) flags |= BrawlerStateFlags.SHIELD;
      if (b.slowTimer > 0) flags |= BrawlerStateFlags.SLOWED;
      if (b.dashTimer > 0) flags |= BrawlerStateFlags.DASHING;
      if (b.hitFlashTimer > 0) flags |= BrawlerStateFlags.HIT_FLASH;
      if (b.revealTimer > 0) flags |= BrawlerStateFlags.REVEALED;

      const reloadProgress =
        b.reloadState.kind === 'reloading'
          ? Math.max(
              1 / 255,
              Math.min(1, b.reloadState.elapsedSec / Math.max(0.05, b.reloadState.durationSec)),
            )
          : 0;

      brawlers.push({
        slot: b.slot,
        brawlerId: b.brawlerId,
        x: b.x,
        y: b.y,
        aimAngle: b.aimAngle,
        hp: Math.max(0, Math.round(b.hp)),
        maxHp: Math.round(b.maxHp),
        ammo: b.ammo,
        reloadProgress,
        superCharge: b.superCharge,
        powerCubes: b.powerCubes,
        flags,
      });
    }

    const projectiles: SnapshotProjectile[] = [];
    for (let i = 0; i < this.activeProjectiles.length; i++) {
      const p = this.activeProjectiles[i];
      if (!p) continue;
      let flags = ProjectileFlags.NONE;
      if (p.isLobbed) flags |= ProjectileFlags.LOBBED;
      if (p.isSuper) flags |= ProjectileFlags.SUPER;
      if (p.isPiercing) flags |= ProjectileFlags.PIERCING;
      projectiles.push({
        id: p.id,
        ownerSlot: p.ownerSlot,
        brawlerId: p.brawlerId,
        x: p.x,
        y: p.y,
        vx: p.vx,
        vy: p.vy,
        z: p.z,
        flags,
      });
    }

    const crates: SnapshotCrate[] = [];
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      if (!c || !c.alive) continue;
      crates.push({ id: c.id, x: c.x, y: c.y, hp: Math.round(c.hp), maxHp: c.maxHp });
    }

    const cubes: SnapshotCube[] = [];
    for (let i = 0; i < this.cubes.length; i++) {
      const cube = this.cubes[i];
      if (!cube || !cube.alive) continue;
      cubes.push({ id: cube.id, x: cube.x, y: cube.y });
    }

    return {
      type: MessageType.SNAPSHOT,
      serverTick: this.tickCount,
      lastProcessedInputSeq,
      poisonRadius: this.poisonRadius,
      remainingSec: this.remainingSec,
      aliveCount: this.aliveCount,
      brawlers,
      projectiles,
      crates,
      cubes,
    };
  }

  getRankings(): MatchRankingEntry[] {
    const sorted = this.brawlers.slice().sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (!a.alive && !b.alive) return b.eliminationOrder - a.eliminationOrder;
      if (b.hp !== a.hp) return b.hp - a.hp;
      return b.kills - a.kills;
    });

    return sorted.map((b, idx) => ({
      slot: b.slot,
      rank: idx + 1,
      kills: b.kills,
      damageDealt: Math.round(b.damageDealt),
      powerCubes: b.powerCubes,
      brawlerId: b.brawlerId,
      isBot: b.isBot,
      nickname: b.nickname,
    }));
  }

  destroyDestructibleWallsInRadius(cx: number, cy: number, radius: number): void {
    const minCol = Math.max(1, Math.floor((cx - radius) / TILE_SIZE));
    const maxCol = Math.min(GRID_COLS - 2, Math.floor((cx + radius) / TILE_SIZE));
    const minRow = Math.max(1, Math.floor((cy - radius) / TILE_SIZE));
    const maxRow = Math.min(GRID_ROWS - 2, Math.floor((cy + radius) / TILE_SIZE));

    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const idx = tileIndex(col, row);
        if (this.tiles[idx] !== TileKind.DESTRUCTIBLE_WALL) continue;
        const tileCx = col * TILE_SIZE + TILE_SIZE / 2;
        const tileCy = row * TILE_SIZE + TILE_SIZE / 2;
        const dx = tileCx - cx;
        const dy = tileCy - cy;
        if (dx * dx + dy * dy <= (radius + TILE_SIZE * 0.5) * (radius + TILE_SIZE * 0.5)) {
          this.tiles[idx] = TileKind.EMPTY;
          this.emitEvent(MatchEventType.WALL_DESTROYED, 0, 0, tileCx, tileCy, idx);
        }
      }
    }
  }

  private emitEvent(
    eventType: MatchEventMessage['eventType'],
    sourceSlot: number,
    targetSlot: number,
    x: number,
    y: number,
    value: number,
  ): void {
    this.onEvent?.({
      type: MessageType.MATCH_EVENT,
      eventType,
      sourceSlot,
      targetSlot,
      x,
      y,
      value: Math.min(65535, Math.max(0, Math.round(value))),
    });
  }

  private updatePoisonCloud(dt: number): void {
    if (this.elapsedSec > POISON_START_SEC) {
      const shrinkDuration = MATCH_DURATION_SEC - POISON_START_SEC - 5;
      const t = Math.min(1, (this.elapsedSec - POISON_START_SEC) / shrinkDuration);
      this.poisonRadius = POISON_START_RADIUS + (POISON_MIN_RADIUS - POISON_START_RADIUS) * t;
    }

    this.poisonDamageTimer += dt;
    if (this.poisonDamageTimer >= 0.5) {
      this.poisonDamageTimer -= 0.5;
      const tickDmg = Math.round(POISON_DPS * 0.5);
      const rSq = this.poisonRadius * this.poisonRadius;
      for (let i = 0; i < this.brawlers.length; i++) {
        const b = this.brawlers[i];
        if (!b || !b.alive) continue;
        const dx = b.x - ARENA_CENTER_X;
        const dy = b.y - ARENA_CENTER_Y;
        if (dx * dx + dy * dy > rSq) {
          this.applyDamageToBrawler(b, tickDmg, 255, false);
        }
      }
    }
  }

  private updateBrawlers(dt: number): void {
    for (let i = 0; i < this.brawlers.length; i++) {
      const b = this.brawlers[i];
      if (!b || !b.alive) continue;

      if (b.revealTimer > 0) b.revealTimer = Math.max(0, b.revealTimer - dt);
      if (b.hitFlashTimer > 0) b.hitFlashTimer = Math.max(0, b.hitFlashTimer - dt);
      if (b.slowTimer > 0) b.slowTimer = Math.max(0, b.slowTimer - dt);
      if (b.shieldTimer > 0) b.shieldTimer = Math.max(0, b.shieldTimer - dt);
      if (b.fireCooldown > 0) b.fireCooldown = Math.max(0, b.fireCooldown - dt);

      b.lastCombatTimer += dt;
      if (b.lastCombatTimer >= REGEN_DELAY_SEC && b.hp < b.maxHp) {
        b.hp = Math.min(b.maxHp, b.hp + b.maxHp * REGEN_FRACTION_PER_SEC * dt);
      }

      if (this.ammoReloadMode === AmmoReloadMode.PER_SLOT) {
        if (b.ammo < MAX_AMMO) {
          b.ammo = Math.min(MAX_AMMO, b.ammo + dt / b.config.reloadSec);
        }
      } else if (b.reloadState.kind === 'reloading') {
        if ((b.lastInput.flags & InputFlags.FIRE) !== 0 && b.ammo >= 1 && b.fireCooldown <= 0) {
          b.reloadState = { kind: 'ready' };
        } else {
          b.reloadState.elapsedSec += dt;
          if (b.reloadState.elapsedSec + 1e-9 >= b.reloadState.durationSec) {
            b.ammo = MAX_AMMO;
            b.reloadState = { kind: 'ready' };
            b.timeSinceLastFireSec = 0;
            this.emitEvent(MatchEventType.AMMO_RELOADED, b.slot, 255, b.x, b.y, MAX_AMMO);
          }
        }
      }

      // Movement: dash overrides normal steering until complete.
      if (b.dashTimer > 0) {
        b.dashTimer = Math.max(0, b.dashTimer - dt);
        const res = stepBrawlerMovement(
          b,
          Math.cos(b.dashAngle),
          Math.sin(b.dashAngle),
          b.dashSpeed,
          dt,
          this.tiles,
        );
        b.x = res.x;
        b.y = res.y;
        this.checkDashHits(b);
      } else {
        const slowMult = b.slowTimer > 0 ? SLOW_SPEED_MULTIPLIER : 1;
        const speedMult = getMoveSpeedMultiplier(this.moveSpeedMode) * slowMult;
        const res = stepBrawlerMovement(
          b,
          b.lastInput.moveX,
          b.lastInput.moveY,
          b.config.moveSpeed * speedMult,
          dt,
          this.tiles,
        );
        b.x = res.x;
        b.y = res.y;
      }

      b.inBush = getTileAtWorld(this.tiles, b.x, b.y) === TileKind.BUSH;

      // Resolve aim angle and range ratio (auto-aim snaps to nearest visible enemy or crate).
      if ((b.lastInput.flags & InputFlags.AUTO_AIM) !== 0) {
        const autoTarget = this.findAutoAimTarget(b);
        if (autoTarget) {
          b.aimAngle = autoTarget.angle;
          b.aimRangeRatio = autoTarget.rangeRatio;
        } else {
          b.aimAngle = b.lastInput.aimAngle;
          b.aimRangeRatio = b.lastInput.aimRangeRatio ?? 1;
        }
      } else {
        b.aimAngle = b.lastInput.aimAngle;
        b.aimRangeRatio = b.lastInput.aimRangeRatio ?? 1;
      }

      // Handle Super & Primary fire.
      let firedPrimary = false;
      if (
        (b.lastInput.flags & InputFlags.SUPER) !== 0 &&
        b.superCharge >= 100 &&
        b.dashTimer <= 0
      ) {
        b.superCharge = 0;
        b.revealTimer = BUSH_REVEAL_DURATION_SEC;
        b.lastCombatTimer = 0;
        b.fireCooldown = 0.25;
        this.executeWeaponAction(b, true);
        this.emitEvent(MatchEventType.SUPER_USED, b.slot, 255, b.x, b.y, b.brawlerId);
      } else if (
        (b.lastInput.flags & InputFlags.FIRE) !== 0 &&
        b.ammo >= 1 &&
        b.fireCooldown <= 0 &&
        b.reloadState.kind === 'ready'
      ) {
        firedPrimary = true;
        if (this.ammoReloadMode === AmmoReloadMode.MAGAZINE) {
          b.ammo = Math.max(0, Math.floor(b.ammo) - 1);
          b.timeSinceLastFireSec = 0;
          if (b.ammo <= 0) {
            b.reloadState = {
              kind: 'reloading',
              elapsedSec: 0,
              durationSec: getMagazineReloadDuration(b.config),
            };
          }
        } else {
          b.ammo -= 1;
        }
        b.revealTimer = BUSH_REVEAL_DURATION_SEC;
        b.lastCombatTimer = 0;
        b.fireCooldown = 0.22;
        this.executeWeaponAction(b, false);
      }

      if (
        this.ammoReloadMode === AmmoReloadMode.MAGAZINE &&
        b.reloadState.kind === 'ready' &&
        b.ammo < MAX_AMMO
      ) {
        if ((b.lastInput.flags & InputFlags.RELOAD) !== 0) {
          b.reloadState = {
            kind: 'reloading',
            elapsedSec: 0,
            durationSec: getMagazineReloadDuration(b.config),
          };
          b.timeSinceLastFireSec = 0;
        } else if (b.ammo > 0 && !firedPrimary) {
          b.timeSinceLastFireSec += dt;
          if (b.timeSinceLastFireSec + 1e-9 >= MAGAZINE_IDLE_RELOAD_DELAY_SEC) {
            b.reloadState = {
              kind: 'reloading',
              elapsedSec: 0,
              durationSec: getMagazineReloadDuration(b.config),
            };
            b.timeSinceLastFireSec = 0;
          }
        }
      }

      // Clear one-shot triggers (FIRE | SUPER | AUTO_AIM | RELOAD) so delayed packets never double-trigger.
      b.lastInput.flags = 0;
    }

    // Soft separation between overlapping brawlers.
    const minDist = BRAWLER_RADIUS * 1.9;
    for (let i = 0; i < this.brawlers.length; i++) {
      const a = this.brawlers[i];
      if (!a || !a.alive) continue;
      for (let j = i + 1; j < this.brawlers.length; j++) {
        const b = this.brawlers[j];
        if (!b || !b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const distSq = dx * dx + dy * dy;
        if (distSq > 0.0001 && distSq < minDist * minDist) {
          const dist = Math.sqrt(distSq);
          const push = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const ny = dy / dist;
          const resA = resolveCircleArenaCollision(
            a.x - nx * push,
            a.y - ny * push,
            BRAWLER_RADIUS,
            this.tiles,
          );
          const resB = resolveCircleArenaCollision(
            b.x + nx * push,
            b.y + ny * push,
            BRAWLER_RADIUS,
            this.tiles,
          );
          a.x = resA.x;
          a.y = resA.y;
          b.x = resB.x;
          b.y = resB.y;
        }
      }
    }
  }

  private checkDashHits(dasher: BrawlerEntity): void {
    const hitDistSq = (BRAWLER_RADIUS * 2.15) ** 2;
    for (let i = 0; i < this.brawlers.length; i++) {
      const other = this.brawlers[i];
      if (!other || !other.alive || other.slot === dasher.slot) continue;
      const bit = 1 << other.slot;
      if ((dasher.dashHitMask & bit) !== 0) continue;
      const dx = other.x - dasher.x;
      const dy = other.y - dasher.y;
      if (dx * dx + dy * dy <= hitDistSq) {
        dasher.dashHitMask |= bit;
        this.applyDamageToBrawler(other, dasher.dashDamage, dasher.slot, true);
        const dist = Math.max(1, Math.sqrt(dx * dx + dy * dy));
        const kb = resolveCircleArenaCollision(
          other.x + (dx / dist) * 65,
          other.y + (dy / dist) * 65,
          BRAWLER_RADIUS,
          this.tiles,
        );
        other.x = kb.x;
        other.y = kb.y;
      }
    }
  }

  private executeWeaponAction(b: BrawlerEntity, isSuper: boolean): void {
    const strategy = getBrawlerStrategy(b.brawlerId);
    const dmgMult = 1 + b.powerCubes * POWER_CUBE_DMG_MULT;
    const ctx = {
      ownerSlot: b.slot,
      config: b.config,
      x: b.x,
      y: b.y,
      aimAngle: b.aimAngle,
      aimRangeRatio: b.aimRangeRatio,
      damageMultiplier: dmgMult,
      spawnProjectile: (spec: ProjectileSpawnSpec): void => {
        this.spawnProjectile(spec);
      },
      startDash: (angle: number, speed: number, durationSec: number, knockbackDamage: number) => {
        b.dashAngle = angle;
        b.dashSpeed = speed;
        b.dashTimer = durationSec;
        b.dashDamage = knockbackDamage;
        b.dashHitMask = 0;
      },
      applyShield: (durationSec: number) => {
        b.shieldTimer = Math.max(b.shieldTimer, durationSec);
      },
      triggerShockwave: (radius: number, damage: number, slowDurationSec: number) => {
        const rSq = radius * radius;
        for (let i = 0; i < this.brawlers.length; i++) {
          const target = this.brawlers[i];
          if (!target || !target.alive || target.slot === b.slot) continue;
          const dx = target.x - b.x;
          const dy = target.y - b.y;
          if (dx * dx + dy * dy <= rSq) {
            target.slowTimer = Math.max(target.slowTimer, slowDurationSec);
            this.applyDamageToBrawler(target, damage, b.slot, true);
          }
        }
        for (let i = 0; i < this.crates.length; i++) {
          const crate = this.crates[i];
          if (!crate || !crate.alive) continue;
          const dx = crate.x - b.x;
          const dy = crate.y - b.y;
          if (dx * dx + dy * dy <= rSq) {
            this.applyDamageToCrate(crate, damage);
          }
        }
      },
    };

    if (isSuper) {
      strategy.fireSuper(ctx);
    } else {
      strategy.firePrimary(ctx);
    }
  }

  private spawnProjectile(spec: ProjectileSpawnSpec): void {
    const p = this.projectilePool.acquire();
    p.id = this.nextProjectileId++;
    p.ownerSlot = spec.ownerSlot;
    p.brawlerId = spec.brawlerId;
    p.x = spec.x;
    p.y = spec.y;
    p.startX = spec.x;
    p.startY = spec.y;
    p.vx = spec.vx;
    p.vy = spec.vy;
    p.z = 0;
    p.damage = spec.damage;
    p.radius = spec.radius;
    p.maxRange = spec.maxRange;
    p.distanceTraveled = 0;
    p.elapsedSec = 0;
    p.flightDurationSec = spec.flightDurationSec;
    p.isSuper = spec.isSuper;
    p.isPiercing = spec.isPiercing;
    p.isLobbed = spec.isLobbed;
    p.splashRadius = spec.splashRadius;
    p.breaksWalls = spec.breaksWalls;
    p.slowDurationSec = spec.slowDurationSec;
    p.hitMask = 0;
    p.targetX = spec.targetX;
    p.targetY = spec.targetY;
    this.activeProjectiles.push(p);
  }

  private rebuildSpatialTree(): void {
    this.spatialTree.clear();
    for (let i = 0; i < this.brawlers.length; i++) {
      const b = this.brawlers[i];
      if (!b || !b.alive) continue;
      this.spatialTree.insert({
        kind: 'brawler',
        slotOrId: b.slot,
        x: b.x,
        y: b.y,
        radius: BRAWLER_RADIUS,
      });
    }
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      if (!c || !c.alive) continue;
      this.spatialTree.insert({
        kind: 'crate',
        slotOrId: c.id,
        x: c.x,
        y: c.y,
        radius: CRATE_RADIUS,
      });
    }
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.activeProjectiles.length - 1; i >= 0; i--) {
      const p = this.activeProjectiles[i];
      if (!p) continue;

      const stepX = p.vx * dt;
      const stepY = p.vy * dt;
      p.x += stepX;
      p.y += stepY;
      p.elapsedSec += dt;
      p.distanceTraveled += Math.hypot(stepX, stepY);

      if (p.isLobbed) {
        const progress = Math.min(1, p.elapsedSec / Math.max(0.05, p.flightDurationSec));
        p.z = Math.sin(progress * Math.PI) * 90;
        if (progress >= 1) {
          this.detonateSplash(p);
          this.removeProjectileAt(i);
        }
        continue;
      }

      // Check wall hit for linear projectiles.
      const tile = getTileAtWorld(this.tiles, p.x, p.y);
      if (isWallTile(tile)) {
        if (p.breaksWalls) {
          this.destroyDestructibleWallsInRadius(p.x, p.y, Math.max(52, p.splashRadius));
        }
        if (p.splashRadius > 0) {
          this.detonateSplash(p);
        }
        this.removeProjectileAt(i);
        continue;
      }

      // Broad-phase QuadTree query for dynamic collisions.
      this.queryBuffer.length = 0;
      this.spatialTree.queryCircle(p.x, p.y, p.radius, this.queryBuffer);

      let expired = false;
      for (let h = 0; h < this.queryBuffer.length; h++) {
        const target = this.queryBuffer[h];
        if (!target) continue;

        if (target.kind === 'brawler') {
          if (target.slotOrId === p.ownerSlot) continue;
          const bit = 1 << target.slotOrId;
          if (p.isPiercing && (p.hitMask & bit) !== 0) continue;

          const victim = this.findBrawler(target.slotOrId);
          if (!victim || !victim.alive) continue;

          if (p.splashRadius > 0) {
            this.detonateSplash(p);
            expired = true;
            break;
          }

          if (p.slowDurationSec > 0) {
            victim.slowTimer = Math.max(victim.slowTimer, p.slowDurationSec);
          }
          this.applyDamageToBrawler(victim, p.damage, p.ownerSlot, !p.isSuper);
          p.hitMask |= bit;

          if (!p.isPiercing) {
            expired = true;
            break;
          }
        } else {
          const crate = this.findCrate(target.slotOrId);
          if (!crate || !crate.alive) continue;
          if (p.splashRadius > 0) {
            this.detonateSplash(p);
            expired = true;
            break;
          }
          this.applyDamageToCrate(crate, p.damage);
          if (!p.isPiercing) {
            expired = true;
            break;
          }
        }
      }

      if (expired || p.distanceTraveled >= p.maxRange) {
        if (!expired && p.splashRadius > 0) {
          this.detonateSplash(p);
        }
        this.removeProjectileAt(i);
      }
    }
  }

  private detonateSplash(p: PooledProjectile): void {
    if (p.breaksWalls) {
      this.destroyDestructibleWallsInRadius(p.x, p.y, p.splashRadius);
    }
    const r = p.splashRadius > 0 ? p.splashRadius : p.radius * 2;
    this.queryBuffer.length = 0;
    this.spatialTree.queryCircle(p.x, p.y, r, this.queryBuffer);

    for (let i = 0; i < this.queryBuffer.length; i++) {
      const target = this.queryBuffer[i];
      if (!target) continue;
      if (target.kind === 'brawler') {
        if (target.slotOrId === p.ownerSlot) continue;
        const victim = this.findBrawler(target.slotOrId);
        if (victim && victim.alive) {
          this.applyDamageToBrawler(victim, p.damage, p.ownerSlot, !p.isSuper);
        }
      } else {
        const crate = this.findCrate(target.slotOrId);
        if (crate && crate.alive) {
          this.applyDamageToCrate(crate, p.damage);
        }
      }
    }
  }

  private removeProjectileAt(index: number): void {
    const p = this.activeProjectiles[index];
    if (!p) return;
    const lastIdx = this.activeProjectiles.length - 1;
    if (index !== lastIdx) {
      const tail = this.activeProjectiles[lastIdx];
      if (tail) {
        this.activeProjectiles[index] = tail;
      }
    }
    this.activeProjectiles.pop();
    this.projectilePool.release(p);
  }

  private applyDamageToBrawler(
    victim: BrawlerEntity,
    rawDamage: number,
    attackerSlot: number,
    chargeSuper: boolean,
  ): void {
    if (!victim.alive) return;

    let damage = rawDamage;
    const attacker = attackerSlot !== 255 ? this.findBrawler(attackerSlot) : undefined;

    if (victim.shieldTimer > 0 && attacker) {
      damage = Math.round(rawDamage * (1 - SHIELD_DAMAGE_REDUCTION));
      const reflected = Math.round(rawDamage * SHIELD_REFLECT_RATIO);
      if (reflected > 0 && attacker.alive && attacker.shieldTimer <= 0) {
        attacker.hp -= reflected;
        attacker.hitFlashTimer = 0.1;
        this.emitEvent(
          MatchEventType.DAMAGE,
          victim.slot,
          attacker.slot,
          attacker.x,
          attacker.y,
          reflected,
        );
      }
    }

    victim.hp -= damage;
    victim.hitFlashTimer = 0.14;
    victim.lastCombatTimer = 0;
    victim.revealTimer = BUSH_REVEAL_DURATION_SEC;

    if (attacker) {
      attacker.damageDealt += damage;
      attacker.lastCombatTimer = 0;
      if (chargeSuper) {
        attacker.superCharge = Math.min(
          100,
          attacker.superCharge + attacker.config.superChargePerHit,
        );
      }
    }

    this.emitEvent(MatchEventType.DAMAGE, attackerSlot, victim.slot, victim.x, victim.y, damage);

    if (victim.hp <= 0) {
      victim.hp = 0;
      victim.alive = false;
      this.eliminationSeq += 1;
      victim.eliminationOrder = this.eliminationSeq;
      if (attacker) {
        attacker.kills += 1;
      }
      this.emitEvent(
        MatchEventType.KILL,
        attackerSlot,
        victim.slot,
        victim.x,
        victim.y,
        victim.kills,
      );

      // Drop 1 + floor(powerCubes / 2), capped at 3 cubes.
      const dropCount = Math.min(3, 1 + Math.floor(victim.powerCubes / 2));
      for (let i = 0; i < dropCount; i++) {
        const angle = this.rng.range(0, Math.PI * 2);
        const dist = dropCount === 1 ? 0 : 28;
        this.cubes.push({
          id: this.nextCubeId++,
          x: Math.max(
            TILE_SIZE + 20,
            Math.min(ARENA_SIZE - TILE_SIZE - 20, victim.x + Math.cos(angle) * dist),
          ),
          y: Math.max(
            TILE_SIZE + 20,
            Math.min(ARENA_SIZE - TILE_SIZE - 20, victim.y + Math.sin(angle) * dist),
          ),
          alive: true,
        });
      }
    }
  }

  private findCrate(id: number): CrateEntity | undefined {
    for (let i = 0; i < this.crates.length; i++) {
      const c = this.crates[i];
      if (c && c.id === id) return c;
    }
    return undefined;
  }

  private applyDamageToCrate(crate: CrateEntity, damage: number): void {
    if (!crate.alive) return;
    crate.hp -= damage;
    if (crate.hp <= 0) {
      crate.hp = 0;
      crate.alive = false;
      this.emitEvent(MatchEventType.CRATE_BROKEN, 255, crate.id, crate.x, crate.y, 0);
      this.cubes.push({
        id: this.nextCubeId++,
        x: crate.x,
        y: crate.y,
        alive: true,
      });
    }
  }

  private updateCubePickups(): void {
    const pickupDistSq = (BRAWLER_RADIUS + CUBE_RADIUS) ** 2;
    for (let i = 0; i < this.cubes.length; i++) {
      const cube = this.cubes[i];
      if (!cube || !cube.alive) continue;
      for (let j = 0; j < this.brawlers.length; j++) {
        const b = this.brawlers[j];
        if (!b || !b.alive) continue;
        const dx = b.x - cube.x;
        const dy = b.y - cube.y;
        if (dx * dx + dy * dy <= pickupDistSq) {
          cube.alive = false;
          b.powerCubes += 1;
          b.maxHp += POWER_CUBE_HP_BONUS;
          b.hp = Math.min(b.maxHp, b.hp + POWER_CUBE_HP_BONUS);
          this.emitEvent(MatchEventType.CUBE_PICKED, b.slot, cube.id, cube.x, cube.y, b.powerCubes);
          break;
        }
      }
    }
  }

  private findAutoAimTarget(
    shooter: BrawlerEntity,
  ): { angle: number; rangeRatio: number } | undefined {
    const maxRangeSq = (shooter.config.attackRange * 1.15) ** 2;
    let bestDistSq = maxRangeSq;
    let bestAngle: number | undefined;

    for (let i = 0; i < this.brawlers.length; i++) {
      const target = this.brawlers[i];
      if (!target || !target.alive || target.slot === shooter.slot) continue;
      if (!this.isBrawlerVisibleTo(shooter.slot, target)) continue;
      const dx = target.x - shooter.x;
      const dy = target.y - shooter.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestAngle = Math.atan2(dy, dx);
      }
    }

    if (bestAngle !== undefined) {
      const dist = Math.sqrt(bestDistSq);
      return {
        angle: bestAngle,
        rangeRatio: Math.max(0, Math.min(1, dist / Math.max(1, shooter.config.attackRange))),
      };
    }

    for (let i = 0; i < this.crates.length; i++) {
      const crate = this.crates[i];
      if (!crate || !crate.alive) continue;
      const dx = crate.x - shooter.x;
      const dy = crate.y - shooter.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestAngle = Math.atan2(dy, dx);
      }
    }
    if (bestAngle !== undefined) {
      const dist = Math.sqrt(bestDistSq);
      return {
        angle: bestAngle,
        rangeRatio: Math.max(0, Math.min(1, dist / Math.max(1, shooter.config.attackRange))),
      };
    }
    return undefined;
  }

  private checkMatchEnd(): void {
    if (this.aliveCount <= 1 || this.elapsedSec >= MATCH_DURATION_SEC) {
      this.ended = true;
    }
  }
}
