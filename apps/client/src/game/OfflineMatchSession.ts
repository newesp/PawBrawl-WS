import {
  BotController,
  type BrawlerId,
  MAX_PLAYERS,
  MatchSimulation,
  SIM_DT,
  getBrawlerConfig,
} from '@pawbrawl/core';
import {
  AmmoReloadMode,
  type AmmoReloadModeValue,
  InputFlags,
  MatchEventType,
  MoveSpeedMode,
  type MoveSpeedModeValue,
  type MatchEventMessage,
  type MatchRankingEntry,
  type SnapshotBrawler,
  type SnapshotMessage,
  type SnapshotProjectile,
} from '@pawbrawl/protocol';
import { FixedTimestepLoop } from '../engine/FixedTimestepLoop.js';
import {
  findAutoAimTarget,
  interpolateProjectiles,
  lerp,
  lerpAngle,
} from '../engine/interpolation.js';
import type { InputManager } from '../engine/InputManager.js';
import type { SynthAudioManager } from '../engine/SynthAudioManager.js';
import type { ArenaRenderer } from '../render/ArenaRenderer.js';
import type { HudUI } from '../ui/HudUI.js';

export interface SessionCallbacks {
  onMatchEnd(rankings: readonly MatchRankingEntry[], localSlot: number): void;
}

/**
 * Local Offline Bot Mode running the exact same MatchSimulation core at 20 Hz.
 */
export class OfflineMatchSession {
  private readonly sim: MatchSimulation;
  private readonly bots: BotController[];
  private readonly loop: FixedTimestepLoop;
  private readonly renderer: ArenaRenderer;
  private readonly input: InputManager;
  private readonly hud: HudUI;
  private readonly audio: SynthAudioManager;
  private readonly callbacks: SessionCallbacks;
  private readonly localSlot = 0;
  private focusSlot = 0;
  private inputSeq = 1;
  private lastAimAngle = 0;
  private lastAimRangeRatio = 1;
  private endedNotified = false;
  private readonly prevBrawlers = new Map<number, { x: number; y: number; aimAngle: number }>();
  private prevProjectiles: readonly SnapshotProjectile[] = [];
  private prevPoisonRadius = 0;

  constructor(
    brawlerId: BrawlerId,
    nickname: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
    renderer: ArenaRenderer,
    input: InputManager,
    hud: HudUI,
    audio: SynthAudioManager,
    callbacks: SessionCallbacks,
  ) {
    this.renderer = renderer;
    this.input = input;
    this.hud = hud;
    this.audio = audio;
    this.callbacks = callbacks;

    const participants = Array.from({ length: MAX_PLAYERS }, (_, slot) => ({
      slot,
      brawlerId: slot === 0 ? brawlerId : ((slot % 6) as BrawlerId),
      isBot: slot !== 0,
      nickname: slot === 0 ? nickname : `Bot-${slot}`,
    }));

    this.sim = new MatchSimulation(participants, {
      seed: Date.now(),
      ammoReloadMode,
      moveSpeedMode,
      onEvent: (event) => {
        this.handleEvent(event);
      },
    });
    this.bots = this.sim.brawlers
      .filter((b) => b.isBot)
      .map((b) => new BotController(this.sim, b, Date.now() + b.slot * 31));

    const speedLabel =
      moveSpeedMode === MoveSpeedMode.SLOW
        ? '慢速'
        : moveSpeedMode === MoveSpeedMode.FAST
          ? '快速'
          : '中速';
    const modeParts = ['離線練習', speedLabel];
    if (ammoReloadMode === AmmoReloadMode.MAGAZINE) {
      modeParts.push('整匣');
    }

    this.renderer.resetMatchState();
    this.hud.setAmmoReloadMode(ammoReloadMode);
    this.hud.setModeLabel(modeParts.join(' · '));
    this.hud.show();
    this.capturePrevState();

    this.loop = new FixedTimestepLoop(
      SIM_DT,
      (dt) => {
        this.fixedUpdate(dt);
      },
      (alpha, frameDt) => {
        this.render(alpha, frameDt);
      },
    );
  }

  start(): void {
    this.input.setMatchActive(true);
    this.loop.start();
  }

  stop(): void {
    this.loop.stop();
    this.input.setMatchActive(false);
    this.hud.hide();
  }

  cycleSpectate(): void {
    const alive = this.sim.brawlers.filter((b) => b.alive).map((b) => b.slot);
    if (alive.length === 0) return;
    const idx = alive.indexOf(this.focusSlot);
    this.focusSlot = alive[(idx + 1) % alive.length] ?? this.localSlot;
  }

  private fixedUpdate(dt: number): void {
    if (this.sim.isEnded) {
      if (!this.endedNotified) {
        this.endedNotified = true;
        this.audio.playVictory();
        this.callbacks.onMatchEnd(this.sim.getRankings(), this.localSlot);
      }
      return;
    }

    const self = this.sim.findBrawler(this.localSlot);
    if (self && self.alive) {
      const screen = this.renderer.getScreenCoords(self.x, self.y);
      const maxRangePx = getBrawlerConfig(self.brawlerId).attackRange;
      const autoAimTarget = findAutoAimTarget(
        this.sim.toSnapshotForViewer(this.localSlot, this.inputSeq),
        this.localSlot,
      );
      const sampled = this.input.sample(screen.x, screen.y, maxRangePx, autoAimTarget);
      this.lastAimAngle = sampled.aimAngle;
      this.lastAimRangeRatio = sampled.aimRangeRatio;
      this.input.setSuperReady(self.superCharge >= 100);

      if (
        (sampled.flags & InputFlags.SUPER) !== 0 &&
        self.superCharge >= 100 &&
        self.dashTimer <= 0
      ) {
        this.audio.playSuper();
      } else if (
        (sampled.flags & InputFlags.FIRE) !== 0 &&
        self.ammo >= 1 &&
        self.fireCooldown <= 0
      ) {
        this.audio.playShot();
      }

      this.sim.submitInput(this.localSlot, {
        moveX: sampled.moveX,
        moveY: sampled.moveY,
        aimAngle: sampled.aimAngle,
        aimRangeRatio: sampled.aimRangeRatio,
        flags: sampled.flags,
        inputSeq: this.inputSeq++,
      });
    }

    for (const bot of this.bots) {
      this.sim.submitInput(bot.slot, bot.update(dt));
    }

    this.capturePrevState();
    this.sim.step(dt);
  }

  private capturePrevState(): void {
    this.prevPoisonRadius = this.sim.currentPoisonRadius;
    this.prevBrawlers.clear();
    for (let i = 0; i < this.sim.brawlers.length; i++) {
      const b = this.sim.brawlers[i];
      if (!b || !b.alive) continue;
      this.prevBrawlers.set(b.slot, { x: b.x, y: b.y, aimAngle: b.aimAngle });
    }
    this.prevProjectiles = this.sim.toSnapshotForViewer(this.focusSlot, this.inputSeq).projectiles;
  }

  private interpolateSnapshot(curr: SnapshotMessage, alpha: number): SnapshotMessage {
    const t = Math.max(0, Math.min(1, alpha));
    if (t >= 1 || this.sim.isEnded) {
      return curr;
    }

    const brawlers = curr.brawlers.map((b): SnapshotBrawler => {
      const prev = this.prevBrawlers.get(b.slot);
      if (!prev) return b;
      if (Math.hypot(b.x - prev.x, b.y - prev.y) > 120) return b;
      return {
        ...b,
        x: lerp(prev.x, b.x, t),
        y: lerp(prev.y, b.y, t),
        aimAngle: lerpAngle(prev.aimAngle, b.aimAngle, t),
      };
    });

    return {
      ...curr,
      poisonRadius: lerp(this.prevPoisonRadius, curr.poisonRadius, t),
      brawlers,
      projectiles: interpolateProjectiles(this.prevProjectiles, curr.projectiles, t),
    };
  }

  private render(alpha: number, frameDt: number): void {
    const self = this.sim.findBrawler(this.localSlot);
    const isSpectating = !self || !self.alive;
    if (isSpectating) {
      const focused = this.sim.findBrawler(this.focusSlot);
      if (!focused || !focused.alive) {
        this.cycleSpectate();
      }
    } else {
      this.focusSlot = this.localSlot;
    }

    const viewerSlot = isSpectating ? this.focusSlot : this.localSlot;
    const rawSnap = this.sim.toSnapshotForViewer(viewerSlot, this.inputSeq);
    const snap = this.interpolateSnapshot(rawSnap, alpha);

    let aimAngle = this.lastAimAngle;
    let aimRangeRatio = this.lastAimRangeRatio;
    let aiming = false;
    if (!isSpectating) {
      const selfSnap = snap.brawlers.find((b) => b.slot === this.localSlot);
      if (selfSnap) {
        const screen = this.renderer.getScreenCoords(selfSnap.x, selfSnap.y);
        const maxRangePx = getBrawlerConfig(selfSnap.brawlerId).attackRange;
        const autoAimTarget = this.input.isJoysticksVisible
          ? findAutoAimTarget(snap, this.localSlot)
          : undefined;
        const aim = this.input.sampleAim(screen.x, screen.y, maxRangePx, autoAimTarget);
        aimAngle = aim.aimAngle;
        aimRangeRatio = aim.aimRangeRatio;
        aiming = aim.aiming;
        this.lastAimAngle = aimAngle;
        this.lastAimRangeRatio = aimRangeRatio;
      }
    }

    this.renderer.renderSnapshot(
      snap,
      this.sim.tiles,
      this.focusSlot,
      {
        angle: aimAngle,
        rangeRatio: aimRangeRatio,
        aiming,
        localSlot: this.localSlot,
      },
      frameDt,
    );
    this.hud.update(snap, this.localSlot, isSpectating, null, this.sim.tiles);
  }

  private handleEvent(event: MatchEventMessage): void {
    if (event.eventType === MatchEventType.DAMAGE) {
      this.renderer.spawnDamageNumber(event.x, event.y, event.value);
      this.renderer.spawnBurst(event.x, event.y, '#fef08a', 4);
      if (event.sourceSlot === this.localSlot || event.targetSlot === this.localSlot) {
        this.audio.playHit();
      }
    } else if (event.eventType === MatchEventType.KILL) {
      this.renderer.spawnBurst(event.x, event.y, '#ef4444', 14);
      this.audio.playKill();
      const victim = this.sim.findBrawler(event.targetSlot);
      this.hud.showToast(`${victim?.nickname ?? 'Brawler'} 遭到淘汰!`);
    } else if (event.eventType === MatchEventType.CUBE_PICKED) {
      this.renderer.spawnBurst(event.x, event.y, '#22c55e', 8);
      if (event.sourceSlot === this.localSlot) {
        this.audio.playPickup();
      }
    } else if (event.eventType === MatchEventType.SUPER_USED) {
      this.renderer.spawnBurst(event.x, event.y, '#fbbf24', 12);
    } else if (event.eventType === MatchEventType.WALL_DESTROYED) {
      this.renderer.spawnBurst(event.x, event.y, '#e08a4f', 10);
    } else if (event.eventType === MatchEventType.AMMO_RELOADED) {
      if (event.sourceSlot === this.localSlot) {
        this.audio.playReload();
        this.hud.triggerReloadFlash();
      }
    }
  }
}
