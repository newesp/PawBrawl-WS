import { Application, Container, Graphics, Sprite, Text, TextStyle, type Texture } from 'pixi.js';
import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_SIZE,
  GRID_COLS,
  GRID_ROWS,
  MAX_AMMO,
  ObjectPool,
  TILE_SIZE,
  TileKind,
  getBrawlerConfig,
  resolveLobbedDistance,
  tileIndex,
} from '@pawbrawl/core';
import {
  BrawlerStateFlags,
  ProjectileFlags,
  type SnapshotBrawler,
  type SnapshotMessage,
} from '@pawbrawl/protocol';
import type { AssetManager } from '../engine/AssetManager.js';
import {
  type BrawlerMotionState,
  createBrawlerMotionState,
  dampFactor,
  stepBrawlerVisualMotion,
} from '../engine/interpolation.js';

interface BrawlerView {
  root: Container;
  shadow: Graphics;
  ring: Graphics;
  sprite: Sprite;
  shieldGfx: Graphics;
  hpBg: Graphics;
  hpFill: Graphics;
  cubeBadge: Text;
  motion: BrawlerMotionState;
}

interface PooledParticle {
  gfx: Graphics;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: number;
  radius: number;
}

interface PooledDamageText {
  text: Text;
  x: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
}

const FLOOR_A = 0x5d9d45;
const FLOOR_B = 0x55923e;
const SOLID_WALL_COLOR = 0x475569;
const SOLID_WALL_TOP = 0x64748b;
const BRICK_COLOR = 0xc26d38;
const BRICK_TOP = 0xe08a4f;
const BUSH_COLOR = 0x2f7a38;
const BUSH_HIGHLIGHT = 0x3f9948;

function hexToNumber(hex: string): number {
  return Number.parseInt(hex.replace('#', ''), 16);
}

/**
 * PixiJS v8 layered renderer with single-atlas Brawler sprites,
 * baked static floor, pooled dynamic sprites/particles/text, and smooth camera.
 */
export class ArenaRenderer {
  private readonly stageEl: HTMLElement;
  private readonly assets: AssetManager;
  private app: Application | null = null;

  private readonly world = new Container();
  private readonly floorLayer = new Container();
  private readonly wallLayer = new Container();
  private readonly crateLayer = new Container();
  private readonly cubeLayer = new Container();
  private readonly entityLayer = new Container();
  private readonly projectileLayer = new Container();
  private readonly bushLayer = new Container();
  private readonly fxLayer = new Container();
  private readonly aimLayer = new Graphics();
  private readonly poisonGfx = new Graphics();

  private readonly wallGfx = new Graphics();
  private readonly crateGfx = new Graphics();
  private readonly cubeGfx = new Graphics();
  private readonly projectileGfx = new Graphics();
  private readonly brawlerViews = new Map<number, BrawlerView>();
  private readonly damageTextStyle = new TextStyle({
    fontFamily: 'Fredoka, Noto Sans TC, sans-serif',
    fontSize: 20,
    fontWeight: '700',
    fill: '#ffffff',
    stroke: { color: '#0f172a', width: 4 },
  });
  private readonly badgeTextStyle = new TextStyle({
    fontFamily: 'Fredoka, sans-serif',
    fontSize: 12,
    fontWeight: '700',
    fill: '#fef08a',
    stroke: { color: '#0f172a', width: 3 },
  });

  private readonly particlePool: ObjectPool<PooledParticle>;
  private readonly activeParticles: PooledParticle[] = [];
  private readonly textPool: ObjectPool<PooledDamageText>;
  private readonly activeTexts: PooledDamageText[] = [];

  private camX = ARENA_CENTER_X;
  private camY = ARENA_CENTER_Y;
  private camInitialized = false;
  private lastTilesVersion = -1;
  private lastWallHash = 0;

  constructor(stageEl: HTMLElement, assets: AssetManager) {
    this.stageEl = stageEl;
    this.assets = assets;

    this.particlePool = new ObjectPool<PooledParticle>(
      () => {
        const gfx = new Graphics();
        gfx.visible = false;
        this.fxLayer.addChild(gfx);
        return { gfx, x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 0.4, color: 0xffffff, radius: 4 };
      },
      (p) => {
        p.gfx.visible = false;
        p.life = 0;
      },
      24,
      140,
    );

    this.textPool = new ObjectPool<PooledDamageText>(
      () => {
        const text = new Text({ text: '', style: this.damageTextStyle });
        text.anchor.set(0.5);
        text.visible = false;
        this.fxLayer.addChild(text);
        return { text, x: 0, y: 0, vy: -45, life: 0, maxLife: 0.7 };
      },
      (t) => {
        t.text.visible = false;
        t.life = 0;
      },
      12,
      48,
    );
  }

  async init(): Promise<void> {
    if (this.app) return;
    const app = new Application();
    await app.init({
      resizeTo: this.stageEl,
      background: 0x0b1929,
      antialias: true,
      autoDensity: true,
      autoStart: false,
      resolution: Math.min(window.devicePixelRatio || 1, 2),
      preference: 'webgl',
    });
    this.app = app;
    this.stageEl.innerHTML = '';
    this.stageEl.appendChild(app.canvas);

    this.wallLayer.addChild(this.wallGfx);
    this.crateLayer.addChild(this.crateGfx);
    this.cubeLayer.addChild(this.cubeGfx);
    this.projectileLayer.addChild(this.projectileGfx);

    this.world.addChild(
      this.floorLayer,
      this.wallLayer,
      this.cubeLayer,
      this.crateLayer,
      this.aimLayer,
      this.entityLayer,
      this.projectileLayer,
      this.bushLayer,
      this.fxLayer,
      this.poisonGfx,
    );
    app.stage.addChild(this.world);
    app.render();
  }

  bakeStaticArena(tiles: Uint8Array): void {
    this.floorLayer.removeChildren();
    this.bushLayer.removeChildren();

    const floor = new Graphics();
    for (let row = 0; row < GRID_ROWS; row++) {
      for (let col = 0; col < GRID_COLS; col++) {
        const isAlt = (row + col) % 2 === 0;
        floor
          .rect(col * TILE_SIZE, row * TILE_SIZE, TILE_SIZE, TILE_SIZE)
          .fill(isAlt ? FLOOR_A : FLOOR_B);
      }
    }
    this.floorLayer.addChild(floor);

    const bushes = new Graphics();
    for (let row = 0; row < GRID_ROWS; row++) {
      for (let col = 0; col < GRID_COLS; col++) {
        if (tiles[tileIndex(col, row)] !== TileKind.BUSH) continue;
        const x = col * TILE_SIZE;
        const y = row * TILE_SIZE;
        bushes
          .roundRect(x + 2, y + 2, TILE_SIZE - 4, TILE_SIZE - 4, 8)
          .fill({ color: BUSH_COLOR, alpha: 0.86 });
        bushes.circle(x + 14, y + 14, 9).fill({ color: BUSH_HIGHLIGHT, alpha: 0.72 });
        bushes.circle(x + 27, y + 24, 10).fill({ color: BUSH_HIGHLIGHT, alpha: 0.65 });
      }
    }
    this.bushLayer.addChild(bushes);

    this.lastWallHash = -1;
    this.redrawWalls(tiles);
  }

  redrawWalls(tiles: Uint8Array): void {
    let hash = 0;
    for (let i = 0; i < tiles.length; i++) {
      const v = tiles[i];
      if (v === TileKind.SOLID_WALL || v === TileKind.DESTRUCTIBLE_WALL) {
        hash = (hash * 31 + i + v) | 0;
      }
    }
    if (hash === this.lastWallHash) return;
    this.lastWallHash = hash;

    this.wallGfx.clear();
    for (let row = 0; row < GRID_ROWS; row++) {
      for (let col = 0; col < GRID_COLS; col++) {
        const kind = tiles[tileIndex(col, row)];
        if (kind !== TileKind.SOLID_WALL && kind !== TileKind.DESTRUCTIBLE_WALL) continue;
        const x = col * TILE_SIZE;
        const y = row * TILE_SIZE;
        const baseColor = kind === TileKind.SOLID_WALL ? SOLID_WALL_COLOR : BRICK_COLOR;
        const topColor = kind === TileKind.SOLID_WALL ? SOLID_WALL_TOP : BRICK_TOP;
        this.wallGfx.rect(x, y, TILE_SIZE, TILE_SIZE).fill(baseColor);
        this.wallGfx.roundRect(x + 2, y + 2, TILE_SIZE - 4, TILE_SIZE - 10, 5).fill(topColor);
        if (kind === TileKind.DESTRUCTIBLE_WALL) {
          this.wallGfx
            .moveTo(x + 4, y + 16)
            .lineTo(x + TILE_SIZE - 4, y + 16)
            .stroke({ color: 0x7c2d12, width: 2 });
        }
      }
    }
  }

  getScreenCoords(worldX: number, worldY: number): { x: number; y: number } {
    const screenW = this.app?.screen.width ?? window.innerWidth;
    const screenH = this.app?.screen.height ?? window.innerHeight;
    return {
      x: screenW / 2 + (worldX - this.camX),
      y: screenH / 2 + (worldY - this.camY),
    };
  }

  spawnBurst(worldX: number, worldY: number, colorHex: string, count = 8): void {
    const color = hexToNumber(colorHex);
    for (let i = 0; i < count; i++) {
      const p = this.particlePool.acquire();
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
      const speed = 70 + Math.random() * 140;
      p.x = worldX;
      p.y = worldY;
      p.vx = Math.cos(angle) * speed;
      p.vy = Math.sin(angle) * speed;
      p.maxLife = 0.25 + Math.random() * 0.2;
      p.life = p.maxLife;
      p.color = color;
      p.radius = 4 + Math.random() * 4;
      p.gfx.clear();
      p.gfx.circle(0, 0, p.radius).fill(p.color);
      p.gfx.position.set(p.x, p.y);
      p.gfx.visible = true;
      p.gfx.alpha = 1;
      this.activeParticles.push(p);
    }
  }

  spawnDamageNumber(worldX: number, worldY: number, amount: number, isHeal = false): void {
    const item = this.textPool.acquire();
    item.x = worldX + (Math.random() - 0.5) * 18;
    item.y = worldY - 34;
    item.vy = -56;
    item.maxLife = 0.65;
    item.life = item.maxLife;
    item.text.text = isHeal ? `+${amount}` : `-${amount}`;
    item.text.style.fill = isHeal ? '#4ade80' : '#fef08a';
    item.text.position.set(item.x, item.y);
    item.text.alpha = 1;
    item.text.visible = true;
    this.activeTexts.push(item);
  }

  renderSnapshot(
    snapshot: SnapshotMessage,
    tiles: Uint8Array,
    focusSlot: number,
    aimInfo: { angle: number; rangeRatio: number; aiming: boolean; localSlot: number },
    frameDt: number,
  ): void {
    if (!this.app) return;
    if (this.lastTilesVersion < 0) {
      this.bakeStaticArena(tiles);
      this.lastTilesVersion = 1;
    } else {
      this.redrawWalls(tiles);
    }

    // Track focus brawler smoothly with camera.
    const focus = snapshot.brawlers.find((b) => b.slot === focusSlot) ?? snapshot.brawlers[0];
    if (focus) {
      if (!this.camInitialized) {
        this.camX = focus.x;
        this.camY = focus.y;
        this.camInitialized = true;
      } else {
        const followAlpha = dampFactor(10, frameDt);
        this.camX += (focus.x - this.camX) * followAlpha;
        this.camY += (focus.y - this.camY) * followAlpha;
      }
    }

    const screenW = this.app.screen.width;
    const screenH = this.app.screen.height;
    this.world.position.set(screenW / 2 - this.camX, screenH / 2 - this.camY);

    // Draw Power Crates.
    this.crateGfx.clear();
    for (let i = 0; i < snapshot.crates.length; i++) {
      const c = snapshot.crates[i];
      if (!c) continue;
      this.crateGfx.roundRect(c.x - 20, c.y - 20, 40, 40, 7).fill(0xb45309);
      this.crateGfx.roundRect(c.x - 16, c.y - 16, 32, 32, 5).fill(0xf59e0b);
      this.crateGfx.rect(c.x - 14, c.y - 3, 28, 6).fill(0x78350f);
      const hpRatio = Math.max(0, c.hp / Math.max(1, c.maxHp));
      this.crateGfx.rect(c.x - 18, c.y - 30, 36, 5).fill(0x0f172a);
      this.crateGfx.rect(c.x - 17, c.y - 29, 34 * hpRatio, 3).fill(0xfef08a);
    }

    // Draw Power Cubes.
    const pulse = 1 + Math.sin(performance.now() / 180) * 0.12;
    this.cubeGfx.clear();
    for (let i = 0; i < snapshot.cubes.length; i++) {
      const cube = snapshot.cubes[i];
      if (!cube) continue;
      const r = 13 * pulse;
      this.cubeGfx.circle(cube.x, cube.y, r + 4).fill({ color: 0x4ade80, alpha: 0.25 });
      this.cubeGfx.roundRect(cube.x - r, cube.y - r, r * 2, r * 2, 5).fill(0x22c55e);
      this.cubeGfx
        .roundRect(cube.x - r * 0.55, cube.y - r * 0.55, r * 1.1, r * 1.1, 3)
        .fill(0x86efac);
    }

    // Aim reticle for local player.
    this.aimLayer.clear();
    const localBrawler = snapshot.brawlers.find((b) => b.slot === aimInfo.localSlot);
    if (localBrawler && aimInfo.aiming) {
      const cfg = getBrawlerConfig(localBrawler.brawlerId);
      const reticle = cfg.aimReticle;
      switch (reticle.kind) {
        case 'lobbed': {
          const dist = resolveLobbedDistance(cfg, aimInfo.rangeRatio);
          const startX = localBrawler.x;
          const startY = localBrawler.y;
          const endX = startX + Math.cos(aimInfo.angle) * dist;
          const endY = startY + Math.sin(aimInfo.angle) * dist;

          // Ground shadow path
          const shadowSegments = 10;
          for (let s = 0; s < shadowSegments; s += 2) {
            const t0 = s / shadowSegments;
            const t1 = Math.min(1, (s + 1) / shadowSegments);
            this.aimLayer
              .moveTo(startX + (endX - startX) * t0, startY + (endY - startY) * t0)
              .lineTo(startX + (endX - startX) * t1, startY + (endY - startY) * t1)
              .stroke({ color: 0x0f172a, width: 3, alpha: 0.25 });
          }

          // Parabolic dashed arc lifted by sin(t * PI) * arcHeight
          const arcSegments = 18;
          for (let s = 0; s < arcSegments; s += 2) {
            const t0 = s / arcSegments;
            const t1 = Math.min(1, (s + 1) / arcSegments);
            const x0 = startX + (endX - startX) * t0;
            const y0 = startY + (endY - startY) * t0 - Math.sin(t0 * Math.PI) * reticle.arcHeight;
            const x1 = startX + (endX - startX) * t1;
            const y1 = startY + (endY - startY) * t1 - Math.sin(t1 * Math.PI) * reticle.arcHeight;
            this.aimLayer
              .moveTo(x0, y0)
              .lineTo(x1, y1)
              .stroke({ color: 0xfef9c3, width: 3, alpha: 0.82 });
          }

          // Exact landing AoE circle + outer ring + center crosshair
          const tint = hexToNumber(cfg.primaryHex);
          this.aimLayer.circle(endX, endY, reticle.splashRadius).fill({ color: tint, alpha: 0.18 });
          this.aimLayer
            .circle(endX, endY, reticle.splashRadius)
            .stroke({ color: 0xfef08a, width: 2.5, alpha: 0.85 });
          this.aimLayer
            .moveTo(endX - 7, endY)
            .lineTo(endX + 7, endY)
            .moveTo(endX, endY - 7)
            .lineTo(endX, endY + 7)
            .stroke({ color: 0xfef08a, width: 2, alpha: 0.9 });
          this.aimLayer.circle(endX, endY, 2.5).fill({ color: 0xffffff, alpha: 0.95 });
          break;
        }
        case 'line': {
          const endX = localBrawler.x + Math.cos(aimInfo.angle) * cfg.attackRange;
          const endY = localBrawler.y + Math.sin(aimInfo.angle) * cfg.attackRange;
          this.aimLayer
            .moveTo(localBrawler.x, localBrawler.y)
            .lineTo(endX, endY)
            .stroke({ color: 0xffffff, width: 3, alpha: 0.42 });
          this.aimLayer.circle(endX, endY, 10).stroke({ color: 0xfef08a, width: 2, alpha: 0.65 });
          if (reticle.splashRadius !== undefined) {
            const tint = hexToNumber(cfg.primaryHex);
            this.aimLayer
              .circle(endX, endY, reticle.splashRadius)
              .fill({ color: tint, alpha: 0.12 });
            this.aimLayer
              .circle(endX, endY, reticle.splashRadius)
              .stroke({ color: 0xfef08a, width: 1.5, alpha: 0.45 });
          }
          break;
        }
        default: {
          const _exhaustive: never = reticle;
          void _exhaustive;
        }
      }
    }

    // Update Brawler views (pooled map keyed by slot).
    const seenSlots = new Set<number>();
    for (let i = 0; i < snapshot.brawlers.length; i++) {
      const b = snapshot.brawlers[i];
      if (!b) continue;
      seenSlots.add(b.slot);
      const view = this.ensureBrawlerView(b);
      this.updateBrawlerView(view, b, b.slot === aimInfo.localSlot, frameDt);
    }
    for (const [slot, view] of this.brawlerViews.entries()) {
      if (!seenSlots.has(slot)) {
        view.root.visible = false;
      }
    }

    // Draw Projectiles.
    this.projectileGfx.clear();
    for (let i = 0; i < snapshot.projectiles.length; i++) {
      const p = snapshot.projectiles[i];
      if (!p) continue;
      const cfg = getBrawlerConfig(p.brawlerId);
      const color = hexToNumber(cfg.primaryHex);
      const isSuper = (p.flags & ProjectileFlags.SUPER) !== 0;
      const isLobbed = (p.flags & ProjectileFlags.LOBBED) !== 0;
      const r = isSuper ? 14 : 9;

      if (isLobbed && p.z > 2) {
        this.projectileGfx
          .ellipse(p.x, p.y + 4, r * 0.9, r * 0.5)
          .fill({ color: 0x000000, alpha: 0.3 });
      }
      this.projectileGfx
        .circle(p.x, p.y - p.z, r + 3)
        .fill({ color: isSuper ? 0xfef08a : 0xffffff, alpha: 0.65 });
      this.projectileGfx.circle(p.x, p.y - p.z, r).fill(color);
    }

    // Draw Poison Cloud ring outside safe radius.
    this.poisonGfx.clear();
    this.poisonGfx
      .rect(-600, -600, ARENA_SIZE + 1200, ARENA_SIZE + 1200)
      .fill({ color: 0x581c87, alpha: 0.48 });
    this.poisonGfx.circle(ARENA_CENTER_X, ARENA_CENTER_Y, snapshot.poisonRadius).cut();
    this.poisonGfx
      .circle(ARENA_CENTER_X, ARENA_CENTER_Y, snapshot.poisonRadius)
      .stroke({ color: 0xc084fc, width: 6, alpha: 0.9 });

    this.updateFx(frameDt);
    this.app.render();
  }

  private ensureBrawlerView(b: SnapshotBrawler): BrawlerView {
    const existing = this.brawlerViews.get(b.slot);
    if (existing) {
      return existing;
    }

    const cfg = getBrawlerConfig(b.brawlerId);
    const root = new Container();
    const shadow = new Graphics();
    shadow.ellipse(0, 6, 22, 11).fill({ color: 0x000000, alpha: 0.32 });

    const ring = new Graphics();
    const texture: Texture | undefined = this.assets.getBrawlerTexture(cfg.slug);
    const sprite = new Sprite(texture);
    sprite.anchor.set(0.5, 0.85);
    sprite.width = 68;
    sprite.height = 68;

    const shieldGfx = new Graphics();
    shieldGfx.circle(0, -18, 34).stroke({ color: 0x38bdf8, width: 4, alpha: 0.9 });
    shieldGfx.visible = false;

    const hpBg = new Graphics();
    hpBg.roundRect(-24, -66, 48, 8, 4).fill(0x0f172a);
    const hpFill = new Graphics();

    const cubeBadge = new Text({ text: '', style: this.badgeTextStyle });
    cubeBadge.anchor.set(0.5);
    cubeBadge.position.set(22, -62);
    cubeBadge.visible = false;

    root.addChild(shadow, ring, sprite, shieldGfx, hpBg, hpFill, cubeBadge);
    this.entityLayer.addChild(root);

    const view: BrawlerView = {
      root,
      shadow,
      ring,
      sprite,
      shieldGfx,
      hpBg,
      hpFill,
      cubeBadge,
      motion: createBrawlerMotionState(b.x, b.y, b.aimAngle, b.slot * 0.9),
    };
    this.brawlerViews.set(b.slot, view);
    return view;
  }

  private updateBrawlerView(
    view: BrawlerView,
    b: SnapshotBrawler,
    isSelf: boolean,
    frameDt: number,
  ): void {
    const cfg = getBrawlerConfig(b.brawlerId);
    const texture = this.assets.getBrawlerTexture(cfg.slug);
    if (texture && view.sprite.texture !== texture) {
      view.sprite.texture = texture;
    }

    const wasHidden = !view.root.visible;
    view.root.visible = true;
    view.root.position.set(b.x, b.y);

    // Subtle bush translucency when standing inside grass.
    const inBush = (b.flags & BrawlerStateFlags.IN_BUSH) !== 0;
    view.root.alpha = inBush ? (isSelf ? 0.72 : 0.85) : 1;

    // Ground ring indicates self vs opponent color.
    view.ring.clear();
    view.ring.ellipse(0, 4, 24, 13).stroke({
      color: isSelf ? 0x22c55e : 0xef4444,
      width: isSelf ? 3.5 : 2.5,
      alpha: 0.9,
    });

    const pose = stepBrawlerVisualMotion(view.motion, b.x, b.y, b.aimAngle, frameDt, wasHidden);
    const baseScale = 68 / 160;
    view.sprite.position.set(0, 4 - pose.bobY);
    view.sprite.scale.set(pose.facingSign * baseScale * pose.squashX, baseScale * pose.squashY);
    view.sprite.rotation = pose.rotation;
    view.shadow.scale.set(pose.shadowScale, pose.shadowScale);

    // Hit flash & slow tint.
    const hitFlash = (b.flags & BrawlerStateFlags.HIT_FLASH) !== 0;
    const slowed = (b.flags & BrawlerStateFlags.SLOWED) !== 0;
    view.sprite.tint = hitFlash ? 0xff7777 : slowed ? 0x93c5fd : 0xffffff;
    view.shieldGfx.visible = (b.flags & BrawlerStateFlags.SHIELD) !== 0;

    // Health bar fill.
    const hpRatio = Math.max(0, Math.min(1, b.hp / Math.max(1, b.maxHp)));
    view.hpFill.clear();
    view.hpFill
      .roundRect(-22, -64, 44 * hpRatio, 4, 2)
      .fill(isSelf ? 0x22c55e : hpRatio > 0.35 ? 0xf97316 : 0xef4444);

    // Power cube badge.
    if (b.powerCubes > 0) {
      view.cubeBadge.text = `⚡${b.powerCubes}`;
      view.cubeBadge.visible = true;
    } else {
      view.cubeBadge.visible = false;
    }

    // Suppress unused warning for MAX_AMMO if referenced later.
    void MAX_AMMO;
  }

  private updateFx(frameDt: number): void {
    for (let i = this.activeParticles.length - 1; i >= 0; i--) {
      const p = this.activeParticles[i];
      if (!p) continue;
      p.life -= frameDt;
      if (p.life <= 0) {
        this.particlePool.release(p);
        this.activeParticles.splice(i, 1);
        continue;
      }
      p.x += p.vx * frameDt;
      p.y += p.vy * frameDt;
      p.vx *= 0.92;
      p.vy *= 0.92;
      p.gfx.position.set(p.x, p.y);
      p.gfx.alpha = p.life / p.maxLife;
    }

    for (let i = this.activeTexts.length - 1; i >= 0; i--) {
      const t = this.activeTexts[i];
      if (!t) continue;
      t.life -= frameDt;
      if (t.life <= 0) {
        this.textPool.release(t);
        this.activeTexts.splice(i, 1);
        continue;
      }
      t.y += t.vy * frameDt;
      t.text.position.set(t.x, t.y);
      t.text.alpha = t.life / t.maxLife;
    }
  }

  resetMatchState(): void {
    this.lastTilesVersion = -1;
    this.camInitialized = false;
    for (const view of this.brawlerViews.values()) {
      view.root.visible = false;
    }
    this.particlePool.resetPoolCount(this.activeParticles);
    this.activeParticles.length = 0;
    this.textPool.resetPoolCount(this.activeTexts);
    this.activeTexts.length = 0;
    this.wallGfx.clear();
    this.crateGfx.clear();
    this.cubeGfx.clear();
    this.projectileGfx.clear();
    this.aimLayer.clear();
    this.poisonGfx.clear();
    this.app?.render();
  }

  destroy(): void {
    this.resetMatchState();
    this.app?.destroy(true, { children: true });
    this.app = null;
  }
}
