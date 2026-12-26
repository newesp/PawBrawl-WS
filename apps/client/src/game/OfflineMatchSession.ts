import {
  BotController,
  type BrawlerId,
  MAX_PLAYERS,
  MatchSimulation,
  SIM_DT,
} from '@pawbrawl/core';
import {
  InputFlags,
  MatchEventType,
  type MatchEventMessage,
  type MatchRankingEntry,
} from '@pawbrawl/protocol';
import { FixedTimestepLoop } from '../engine/FixedTimestepLoop.js';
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
  private lastAiming = false;
  private endedNotified = false;

  constructor(
    brawlerId: BrawlerId,
    nickname: string,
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
      onEvent: (event) => {
        this.handleEvent(event);
      },
    });
    this.bots = this.sim.brawlers
      .filter((b) => b.isBot)
      .map((b) => new BotController(this.sim, b, Date.now() + b.slot * 31));

    this.renderer.resetMatchState();
    this.hud.setModeLabel('離線練習');
    this.hud.show();

    this.loop = new FixedTimestepLoop(
      SIM_DT,
      (dt) => {
        this.fixedUpdate(dt);
      },
      (_alpha, frameDt) => {
        this.render(frameDt);
      },
    );
  }

  start(): void {
    this.loop.start();
  }

  stop(): void {
    this.loop.stop();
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
      const sampled = this.input.sample(screen.x, screen.y);
      this.lastAimAngle = sampled.aimAngle;
      this.lastAiming = sampled.aiming;
      this.input.setSuperReady(self.superCharge >= 100);

      if ((sampled.flags & InputFlags.SUPER) !== 0 && self.superCharge >= 100) {
        this.audio.playSuper();
      } else if ((sampled.flags & InputFlags.FIRE) !== 0 && self.ammo >= 1) {
        this.audio.playShot();
      }

      this.sim.submitInput(this.localSlot, {
        moveX: sampled.moveX,
        moveY: sampled.moveY,
        aimAngle: sampled.aimAngle,
        flags: sampled.flags,
        inputSeq: this.inputSeq++,
      });
    }

    for (const bot of this.bots) {
      this.sim.submitInput(bot.slot, bot.update(dt));
    }

    this.sim.step(dt);
  }

  private render(frameDt: number): void {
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
    const snap = this.sim.toSnapshotForViewer(viewerSlot, this.inputSeq);
    this.renderer.renderSnapshot(
      snap,
      this.sim.tiles,
      this.focusSlot,
      {
        angle: this.lastAimAngle,
        aiming: this.lastAiming && !isSpectating,
        localSlot: this.localSlot,
      },
      frameDt,
    );
    this.hud.update(snap, this.localSlot, isSpectating, null);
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
    }
  }
}
