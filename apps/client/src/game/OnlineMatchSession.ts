import { SIM_DT, createDefaultArena, getBrawlerConfig, tileIndex } from '@pawbrawl/core';
import {
  AmmoReloadMode,
  type AmmoReloadModeValue,
  InputFlags,
  MatchEventType,
  MessageType,
  MoveSpeedMode,
  type MoveSpeedModeValue,
  type MatchEventMessage,
  type MatchRankingEntry,
  type SnapshotMessage,
} from '@pawbrawl/protocol';
import { FixedTimestepLoop } from '../engine/FixedTimestepLoop.js';
import { findAutoAimTarget } from '../engine/interpolation.js';
import type { InputManager } from '../engine/InputManager.js';
import type { SynthAudioManager } from '../engine/SynthAudioManager.js';
import type { GameSocketClient } from '../net/GameSocketClient.js';
import { SnapshotInterpolator } from '../net/SnapshotInterpolator.js';
import type { ArenaRenderer } from '../render/ArenaRenderer.js';
import type { HudUI } from '../ui/HudUI.js';

/**
 * Authoritative multiplayer session driven by binary WebSocket snapshots,
 * 100ms entity interpolation, and client-side prediction/reconciliation.
 */
export class OnlineMatchSession {
  private readonly socket: GameSocketClient;
  private readonly localSlot: number;
  private readonly brawlerId: number;
  private readonly renderer: ArenaRenderer;
  private readonly input: InputManager;
  private readonly hud: HudUI;
  private readonly audio: SynthAudioManager;
  private readonly interpolator: SnapshotInterpolator;
  private readonly tiles: Uint8Array;
  private readonly loop: FixedTimestepLoop;

  private focusSlot: number;
  private inputSeq = 1;
  private lastAimAngle = 0;
  private lastAimRangeRatio = 1;
  private lastShotAudioMs = 0;
  private lastSampled: SnapshotMessage | null = null;
  private lastEventUnsub: (() => void) | null = null;

  constructor(
    socket: GameSocketClient,
    localSlot: number,
    brawlerId: number,
    roomCode: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
    renderer: ArenaRenderer,
    input: InputManager,
    hud: HudUI,
    audio: SynthAudioManager,
  ) {
    this.socket = socket;
    this.localSlot = localSlot;
    this.focusSlot = localSlot;
    this.brawlerId = brawlerId;
    this.renderer = renderer;
    this.input = input;
    this.hud = hud;
    this.audio = audio;
    this.interpolator = new SnapshotInterpolator(moveSpeedMode);
    this.tiles = createDefaultArena().tiles.slice();

    const speedLabel =
      moveSpeedMode === MoveSpeedMode.SLOW
        ? '慢速'
        : moveSpeedMode === MoveSpeedMode.FAST
          ? '快速'
          : '中速';
    const modeParts = [`ONLINE · ${roomCode}`, speedLabel];
    if (ammoReloadMode === AmmoReloadMode.MAGAZINE) {
      modeParts.push('整匣');
    }

    this.renderer.resetMatchState();
    this.hud.setAmmoReloadMode(ammoReloadMode);
    this.hud.setModeLabel(modeParts.join(' · '));
    this.hud.show();

    this.lastEventUnsub = this.socket.events.on('message', (msg) => {
      if (msg.type === MessageType.SNAPSHOT) {
        this.interpolator.pushSnapshot(msg, this.localSlot, this.tiles, performance.now());
      } else if (msg.type === MessageType.MATCH_EVENT) {
        this.handleEvent(msg);
      }
    });

    this.loop = new FixedTimestepLoop(
      SIM_DT,
      () => {
        this.fixedUpdate();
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
    this.lastEventUnsub?.();
    this.lastEventUnsub = null;
    this.interpolator.reset();
    this.hud.hide();
  }

  cycleSpectate(): void {
    if (!this.lastSampled) return;
    const alive = this.lastSampled.brawlers.map((b) => b.slot);
    if (alive.length === 0) return;
    const idx = alive.indexOf(this.focusSlot);
    const nextSlot = alive[(idx + 1) % alive.length] ?? this.localSlot;
    this.focusSlot = nextSlot;
    this.socket.send({ type: MessageType.SPECTATE_TARGET, targetSlot: nextSlot });
  }

  notifyMatchEnd(_rankings: readonly MatchRankingEntry[]): void {
    this.audio.playVictory();
  }

  private fixedUpdate(): void {
    const self = this.lastSampled?.brawlers.find((b) => b.slot === this.localSlot);
    const screen = self
      ? this.renderer.getScreenCoords(self.x, self.y)
      : { x: window.innerWidth / 2, y: window.innerHeight / 2 };

    const maxRangePx = getBrawlerConfig(self?.brawlerId ?? this.brawlerId).attackRange;
    const autoAimTarget = this.lastSampled
      ? findAutoAimTarget(this.lastSampled, this.localSlot)
      : undefined;
    const sampled = this.input.sample(screen.x, screen.y, maxRangePx, autoAimTarget);
    this.lastAimAngle = sampled.aimAngle;
    this.lastAimRangeRatio = sampled.aimRangeRatio;
    if (self) {
      this.input.setSuperReady(self.superCharge >= 100);
    }

    const seq = this.inputSeq++;
    if (self) {
      this.interpolator.predictLocalStep(
        seq,
        sampled.moveX,
        sampled.moveY,
        this.brawlerId,
        this.tiles,
        SIM_DT,
      );
      const nowMs = performance.now();
      if ((sampled.flags & InputFlags.SUPER) !== 0 && self.superCharge >= 100) {
        this.audio.playSuper();
        this.lastShotAudioMs = nowMs;
      } else if (
        (sampled.flags & InputFlags.FIRE) !== 0 &&
        self.ammo >= 1 &&
        nowMs - this.lastShotAudioMs >= 220
      ) {
        this.audio.playShot();
        this.lastShotAudioMs = nowMs;
      }
    }

    this.socket.send({
      type: MessageType.PLAYER_INPUT,
      inputSeq: seq,
      moveX: sampled.moveX,
      moveY: sampled.moveY,
      aimAngle: sampled.aimAngle,
      aimRangeRatio: sampled.aimRangeRatio,
      flags: sampled.flags,
    });
  }

  private render(alpha: number, frameDt: number): void {
    const snap = this.interpolator.sample(performance.now(), this.localSlot, alpha);
    if (!snap) return;
    this.lastSampled = snap;

    const self = snap.brawlers.find((b) => b.slot === this.localSlot);
    const isSpectating = !self;
    if (isSpectating) {
      if (!snap.brawlers.some((b) => b.slot === this.focusSlot)) {
        this.cycleSpectate();
      }
    } else {
      this.focusSlot = this.localSlot;
    }

    let aimAngle = this.lastAimAngle;
    let aimRangeRatio = this.lastAimRangeRatio;
    let aiming = false;
    if (self && !isSpectating) {
      const screen = this.renderer.getScreenCoords(self.x, self.y);
      const maxRangePx = getBrawlerConfig(self.brawlerId).attackRange;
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

    this.renderer.renderSnapshot(
      snap,
      this.tiles,
      this.focusSlot,
      {
        angle: aimAngle,
        rangeRatio: aimRangeRatio,
        aiming,
        localSlot: this.localSlot,
      },
      frameDt,
    );
    this.hud.update(snap, this.localSlot, isSpectating, this.socket.metrics, this.tiles);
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
      this.hud.showToast('有人遭到淘汰!');
    } else if (event.eventType === MatchEventType.CUBE_PICKED) {
      this.renderer.spawnBurst(event.x, event.y, '#22c55e', 8);
      if (event.sourceSlot === this.localSlot) {
        this.audio.playPickup();
      }
    } else if (event.eventType === MatchEventType.SUPER_USED) {
      this.renderer.spawnBurst(event.x, event.y, '#fbbf24', 12);
    } else if (event.eventType === MatchEventType.WALL_DESTROYED) {
      // Mirror destroyed wall locally so rendering stays in sync without resending full tilemap.
      if (event.value >= 0 && event.value < this.tiles.length) {
        this.tiles[event.value] = 0;
        const _idx = tileIndex(0, 0);
        void _idx;
      }
      this.renderer.spawnBurst(event.x, event.y, '#e08a4f', 10);
    } else if (event.eventType === MatchEventType.AMMO_RELOADED) {
      if (event.sourceSlot === this.localSlot) {
        this.audio.playReload();
        this.hud.triggerReloadFlash();
      }
    }
  }
}
