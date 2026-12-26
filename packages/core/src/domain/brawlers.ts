export type BrawlerId = 0 | 1 | 2 | 3 | 4 | 5;

export type AimReticleSpec =
  | { readonly kind: 'line'; readonly splashRadius?: number }
  | {
      readonly kind: 'lobbed';
      readonly splashRadius: number;
      readonly minRangeRatio: number;
      readonly maxRangeRatio: number;
      readonly arcHeight: number;
    };

export const MAGAZINE_RELOAD_MULTIPLIER = 1.35;
export const MAGAZINE_IDLE_RELOAD_DELAY_SEC = 1.5;

export interface BrawlerConfig {
  readonly id: BrawlerId;
  readonly slug: string;
  readonly displayName: string;
  readonly primaryHex: string;
  readonly roleLabel: string;
  readonly maxHp: number;
  readonly moveSpeed: number; // world units / sec
  readonly reloadSec: number; // seconds per Ammo slot
  readonly attackRange: number;
  readonly attackDamage: number;
  readonly projectileSpeed: number;
  readonly projectileRadius: number;
  readonly superChargePerHit: number; // 0..100
  readonly aimReticle: AimReticleSpec;
  readonly attackSummary: string;
  readonly superSummary: string;
  readonly statBars: {
    readonly offense: number; // 1..5
    readonly health: number; // 1..5
    readonly mobility: number; // 1..5
  };
}

export const BRAWLER_CONFIGS: readonly BrawlerConfig[] = [
  {
    id: 0,
    slug: 'jet-bunny',
    displayName: 'Jet Bunny',
    primaryHex: '#14B8A6',
    roleLabel: '速射突擊',
    maxHp: 3800,
    moveSpeed: 280,
    reloadSec: 0.9,
    attackRange: 390,
    attackDamage: 460,
    projectileSpeed: 760,
    projectileRadius: 10,
    superChargePerHit: 18,
    aimReticle: { kind: 'line' },
    attackSummary: '3 連發快速光彈',
    superSummary: '噴射衝刺並擊退沿途敵人',
    statBars: { offense: 4, health: 2, mobility: 5 },
  },
  {
    id: 1,
    slug: 'rocket-bear',
    displayName: 'Rocket Bear',
    primaryHex: '#EF4444',
    roleLabel: '重裝砲手',
    maxHp: 5800,
    moveSpeed: 225,
    reloadSec: 1.45,
    attackRange: 410,
    attackDamage: 920,
    projectileSpeed: 540,
    projectileRadius: 16,
    superChargePerHit: 28,
    aimReticle: { kind: 'line', splashRadius: 68 },
    attackSummary: '高傷害範圍爆裂火箭',
    superSummary: '巨型火箭（可炸毀紅磚掩體）',
    statBars: { offense: 5, health: 5, mobility: 2 },
  },
  {
    id: 2,
    slug: 'sparky-cat',
    displayName: 'Sparky Cat',
    primaryHex: '#A855F7',
    roleLabel: '近戰散彈',
    maxHp: 4600,
    moveSpeed: 260,
    reloadSec: 1.15,
    attackRange: 270,
    attackDamage: 380,
    projectileSpeed: 680,
    projectileRadius: 11,
    superChargePerHit: 16,
    aimReticle: { kind: 'line' },
    attackSummary: '扇形 3 發電弧散彈',
    superSummary: '雷電震波（範圍傷害 + 減速）',
    statBars: { offense: 4, health: 4, mobility: 4 },
  },
  {
    id: 3,
    slug: 'turbo-fox',
    displayName: 'Turbo Fox',
    primaryHex: '#F59E0B',
    roleLabel: '遠程狙擊',
    maxHp: 3400,
    moveSpeed: 255,
    reloadSec: 1.5,
    attackRange: 540,
    attackDamage: 1080,
    projectileSpeed: 980,
    projectileRadius: 9,
    superChargePerHit: 32,
    aimReticle: { kind: 'line' },
    attackSummary: '超高速長距離狙擊彈',
    superSummary: '3 連發穿透雷射光束',
    statBars: { offense: 5, health: 2, mobility: 3 },
  },
  {
    id: 4,
    slug: 'astro-frog',
    displayName: 'Astro Frog',
    primaryHex: '#3B82F6',
    roleLabel: '拋射投擲',
    maxHp: 3900,
    moveSpeed: 245,
    reloadSec: 1.35,
    attackRange: 440,
    attackDamage: 780,
    projectileSpeed: 420,
    projectileRadius: 14,
    superChargePerHit: 26,
    aimReticle: {
      kind: 'lobbed',
      splashRadius: 74,
      minRangeRatio: 0.2,
      maxRangeRatio: 1.0,
      arcHeight: 90,
    },
    attackSummary: '可越牆的星際拋物線爆彈',
    superSummary: '3 連發區域轟炸',
    statBars: { offense: 4, health: 3, mobility: 3 },
  },
  {
    id: 5,
    slug: 'dash-panda',
    displayName: 'Dash Panda',
    primaryHex: '#EC4899',
    roleLabel: '護盾近衛',
    maxHp: 5200,
    moveSpeed: 265,
    reloadSec: 1.05,
    attackRange: 255,
    attackDamage: 520,
    projectileSpeed: 640,
    projectileRadius: 13,
    superChargePerHit: 22,
    aimReticle: { kind: 'line' },
    attackSummary: '高速雙重連擊',
    superSummary: '能量護盾突進並擊退反傷',
    statBars: { offense: 3, health: 5, mobility: 4 },
  },
] as const satisfies readonly BrawlerConfig[];

export function isBrawlerId(value: number): value is BrawlerId {
  return Number.isInteger(value) && value >= 0 && value <= 5;
}

export function getBrawlerConfig(id: number): BrawlerConfig {
  const safeId = isBrawlerId(id) ? id : 0;
  return BRAWLER_CONFIGS[safeId] ?? BRAWLER_CONFIGS[0]!;
}

export function resolveLobbedDistance(config: BrawlerConfig, aimRangeRatio: number): number {
  const ratio = Number.isFinite(aimRangeRatio) ? aimRangeRatio : 1;
  const minRatio = config.aimReticle.kind === 'lobbed' ? config.aimReticle.minRangeRatio : 0.2;
  const maxRatio = config.aimReticle.kind === 'lobbed' ? config.aimReticle.maxRangeRatio : 1.0;
  const clamped = Math.max(minRatio, Math.min(maxRatio, ratio));
  return config.attackRange * clamped;
}

export function getMagazineReloadDuration(config: BrawlerConfig): number {
  return config.reloadSec * MAGAZINE_RELOAD_MULTIPLIER;
}

export interface WeaponActionContext {
  readonly ownerSlot: number;
  readonly config: BrawlerConfig;
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly aimRangeRatio: number;
  readonly damageMultiplier: number;
  spawnProjectile(spec: ProjectileSpawnSpec): void;
  startDash(angle: number, speed: number, durationSec: number, knockbackDamage: number): void;
  applyShield(durationSec: number): void;
  triggerShockwave(radius: number, damage: number, slowDurationSec: number): void;
}

export interface ProjectileSpawnSpec {
  readonly ownerSlot: number;
  readonly brawlerId: BrawlerId;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly damage: number;
  readonly radius: number;
  readonly maxRange: number;
  readonly isSuper: boolean;
  readonly isPiercing: boolean;
  readonly isLobbed: boolean;
  readonly splashRadius: number;
  readonly breaksWalls: boolean;
  readonly slowDurationSec: number;
  readonly flightDurationSec: number;
  readonly targetX: number;
  readonly targetY: number;
}

/**
 * Strategy pattern interface separating each Brawler's primary Ammo attack
 * and Super ability from the core match simulation loop.
 */
export interface BrawlerWeaponStrategy {
  firePrimary(ctx: WeaponActionContext): void;
  fireSuper(ctx: WeaponActionContext): void;
}

function makeLinearProjectile(
  ctx: WeaponActionContext,
  angleOffset: number,
  options: {
    damage?: number;
    speed?: number;
    radius?: number;
    range?: number;
    isSuper?: boolean;
    isPiercing?: boolean;
    splashRadius?: number;
    breaksWalls?: boolean;
    slowDurationSec?: number;
  } = {},
): ProjectileSpawnSpec {
  const angle = ctx.aimAngle + angleOffset;
  const speed = options.speed ?? ctx.config.projectileSpeed;
  const range = options.range ?? ctx.config.attackRange;
  return {
    ownerSlot: ctx.ownerSlot,
    brawlerId: ctx.config.id,
    x: ctx.x + Math.cos(angle) * 20,
    y: ctx.y + Math.sin(angle) * 20,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    damage: Math.round((options.damage ?? ctx.config.attackDamage) * ctx.damageMultiplier),
    radius: options.radius ?? ctx.config.projectileRadius,
    maxRange: range,
    isSuper: options.isSuper ?? false,
    isPiercing: options.isPiercing ?? false,
    isLobbed: false,
    splashRadius: options.splashRadius ?? 0,
    breaksWalls: options.breaksWalls ?? false,
    slowDurationSec: options.slowDurationSec ?? 0,
    flightDurationSec: range / speed,
    targetX: ctx.x + Math.cos(angle) * range,
    targetY: ctx.y + Math.sin(angle) * range,
  };
}

function makeLobbedProjectile(
  ctx: WeaponActionContext,
  angleOffset: number,
  dist: number,
  options: {
    damage: number;
    radius: number;
    splashRadius: number;
    isSuper: boolean;
    breaksWalls?: boolean;
  },
): ProjectileSpawnSpec {
  const angle = ctx.aimAngle + angleOffset;
  const targetX = ctx.x + Math.cos(angle) * dist;
  const targetY = ctx.y + Math.sin(angle) * dist;
  const flightDurationSec = Math.max(0.35, Math.min(0.85, dist / ctx.config.projectileSpeed));
  return {
    ownerSlot: ctx.ownerSlot,
    brawlerId: ctx.config.id,
    x: ctx.x,
    y: ctx.y,
    vx: (targetX - ctx.x) / flightDurationSec,
    vy: (targetY - ctx.y) / flightDurationSec,
    damage: Math.round(options.damage * ctx.damageMultiplier),
    radius: options.radius,
    maxRange: dist,
    isSuper: options.isSuper,
    isPiercing: false,
    isLobbed: true,
    splashRadius: options.splashRadius,
    breaksWalls: options.breaksWalls ?? false,
    slowDurationSec: 0,
    flightDurationSec,
    targetX,
    targetY,
  };
}

class JetBunnyStrategy implements BrawlerWeaponStrategy {
  firePrimary(ctx: WeaponActionContext): void {
    // Rapid 3-shot tight burst.
    ctx.spawnProjectile(makeLinearProjectile(ctx, -0.08));
    ctx.spawnProjectile(makeLinearProjectile(ctx, 0, { speed: ctx.config.projectileSpeed * 1.05 }));
    ctx.spawnProjectile(makeLinearProjectile(ctx, 0.08));
  }

  fireSuper(ctx: WeaponActionContext): void {
    ctx.startDash(ctx.aimAngle, 690, 0.35, Math.round(900 * ctx.damageMultiplier));
  }
}

class RocketBearStrategy implements BrawlerWeaponStrategy {
  firePrimary(ctx: WeaponActionContext): void {
    ctx.spawnProjectile(makeLinearProjectile(ctx, 0, { splashRadius: 68 }));
  }

  fireSuper(ctx: WeaponActionContext): void {
    ctx.spawnProjectile(
      makeLinearProjectile(ctx, 0, {
        damage: 1800,
        speed: 620,
        radius: 22,
        range: 520,
        isSuper: true,
        splashRadius: 115,
        breaksWalls: true,
      }),
    );
  }
}

class SparkyCatStrategy implements BrawlerWeaponStrategy {
  firePrimary(ctx: WeaponActionContext): void {
    // 3-pellet electric fan shotgun.
    const offsets = [-0.24, 0, 0.24];
    for (let i = 0; i < offsets.length; i++) {
      ctx.spawnProjectile(makeLinearProjectile(ctx, offsets[i] ?? 0));
    }
  }

  fireSuper(ctx: WeaponActionContext): void {
    ctx.triggerShockwave(175, Math.round(1150 * ctx.damageMultiplier), 2.5);
  }
}

class TurboFoxStrategy implements BrawlerWeaponStrategy {
  firePrimary(ctx: WeaponActionContext): void {
    ctx.spawnProjectile(makeLinearProjectile(ctx, 0));
  }

  fireSuper(ctx: WeaponActionContext): void {
    const offsets = [-0.07, 0, 0.07];
    for (let i = 0; i < offsets.length; i++) {
      ctx.spawnProjectile(
        makeLinearProjectile(ctx, offsets[i] ?? 0, {
          damage: 980,
          speed: 1120,
          radius: 12,
          range: 610,
          isSuper: true,
          isPiercing: true,
        }),
      );
    }
  }
}

class AstroFrogStrategy implements BrawlerWeaponStrategy {
  firePrimary(ctx: WeaponActionContext): void {
    const dist = resolveLobbedDistance(ctx.config, ctx.aimRangeRatio);
    ctx.spawnProjectile(
      makeLobbedProjectile(ctx, 0, dist, {
        damage: ctx.config.attackDamage,
        radius: ctx.config.projectileRadius,
        splashRadius: 74,
        isSuper: false,
      }),
    );
  }

  fireSuper(ctx: WeaponActionContext): void {
    const baseScale = Math.max(
      0.35,
      Math.min(1, Number.isFinite(ctx.aimRangeRatio) ? ctx.aimRangeRatio : 1),
    );
    ctx.spawnProjectile(
      makeLobbedProjectile(ctx, -0.22, ctx.config.attackRange * 0.9 * baseScale, {
        damage: 920,
        radius: 16,
        splashRadius: 88,
        isSuper: true,
      }),
    );
    ctx.spawnProjectile(
      makeLobbedProjectile(ctx, 0, ctx.config.attackRange * 1.0 * baseScale, {
        damage: 1050,
        radius: 18,
        splashRadius: 96,
        isSuper: true,
        breaksWalls: true,
      }),
    );
    ctx.spawnProjectile(
      makeLobbedProjectile(ctx, 0.22, ctx.config.attackRange * 0.9 * baseScale, {
        damage: 920,
        radius: 16,
        splashRadius: 88,
        isSuper: true,
      }),
    );
  }
}

class DashPandaStrategy implements BrawlerWeaponStrategy {
  firePrimary(ctx: WeaponActionContext): void {
    ctx.spawnProjectile(makeLinearProjectile(ctx, -0.14));
    ctx.spawnProjectile(makeLinearProjectile(ctx, 0.14));
  }

  fireSuper(ctx: WeaponActionContext): void {
    ctx.applyShield(2.8);
    ctx.startDash(ctx.aimAngle, 610, 0.3, Math.round(760 * ctx.damageMultiplier));
  }
}

const BRAWLER_STRATEGIES: Readonly<Record<BrawlerId, BrawlerWeaponStrategy>> = {
  0: new JetBunnyStrategy(),
  1: new RocketBearStrategy(),
  2: new SparkyCatStrategy(),
  3: new TurboFoxStrategy(),
  4: new AstroFrogStrategy(),
  5: new DashPandaStrategy(),
};

export function getBrawlerStrategy(id: BrawlerId): BrawlerWeaponStrategy {
  return BRAWLER_STRATEGIES[id];
}
