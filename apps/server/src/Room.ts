import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  BotController,
  type BrawlerId,
  MAX_PLAYERS,
  MatchSimulation,
  SIM_DT,
  SIM_TICK_RATE,
  getBrawlerConfig,
  isBrawlerId,
} from '@pawbrawl/core';
import {
  type AmmoReloadModeValue,
  BinaryWriter,
  ErrorCode,
  type MatchEventMessage,
  MessageType,
  type MoveSpeedModeValue,
  type PlayerInputMessage,
  type ProtocolMessage,
  type RoomMemberInfo,
  RoomPhase,
  type RoomPhaseValue,
  type RoomSummary,
  encodePacket,
  isAmmoReloadMode,
  isMoveSpeedMode,
} from '@pawbrawl/protocol';
import type { ServerConfig } from './config.js';

export interface RoomSeat {
  readonly slot: number;
  readonly joinedOrder: number;
  readonly playerToken: string;
  nickname: string;
  brawlerId: BrawlerId;
  isBot: boolean;
  connected: boolean;
  socket: WebSocket | null;
  disconnectTimer: NodeJS.Timeout | null;
  lastProcessedInputSeq: number;
  lastEnqueuedInputSeq: number;
  readonly inputQueue: PlayerInputMessage[];
  spectateSlot: number | null;
}

export interface JoinRoomResult {
  readonly ok: true;
  readonly seat: RoomSeat;
  readonly reconnected: boolean;
}

export interface JoinRoomError {
  readonly ok: false;
  readonly code: (typeof ErrorCode)[keyof typeof ErrorCode];
  readonly message: string;
}

const BOT_NAMES = ['Bot-Jet', 'Bot-Bear', 'Bot-Volt', 'Bot-Fox', 'Bot-Frog', 'Bot-Dash'] as const;
const MAX_INPUT_QUEUE = 4;

export class Room {
  readonly roomCode: string;
  readonly isPrivate: boolean;
  readonly createdAt: number;

  private readonly config: ServerConfig;
  private readonly onDispose: (roomCode: string) => void;
  private readonly writer = new BinaryWriter(512);
  private readonly seats: Array<RoomSeat | null> = Array.from({ length: MAX_PLAYERS }, () => null);
  private readonly bots = new Map<number, BotController>();

  private phase: RoomPhaseValue = RoomPhase.WAITING;
  private ammoReloadMode: AmmoReloadModeValue;
  private moveSpeedMode: MoveSpeedModeValue;
  private hostSlot = -1;
  private joinCounter = 0;
  private seqCounter = 0;
  private lastActivityAt: number;
  private countdownRemainingMs = 0;
  private tickTimer: NodeJS.Timeout | null = null;
  private simulation: MatchSimulation | null = null;
  private disposed = false;

  constructor(
    roomCode: string,
    isPrivate: boolean,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
    config: ServerConfig,
    onDispose: (roomCode: string) => void,
  ) {
    this.roomCode = roomCode;
    this.isPrivate = isPrivate;
    this.ammoReloadMode = ammoReloadMode;
    this.moveSpeedMode = moveSpeedMode;
    this.config = config;
    this.onDispose = onDispose;
    this.createdAt = Date.now();
    this.lastActivityAt = this.createdAt;
  }

  get currentPhase(): RoomPhaseValue {
    return this.phase;
  }

  get currentAmmoReloadMode(): AmmoReloadModeValue {
    return this.ammoReloadMode;
  }

  get currentMoveSpeedMode(): MoveSpeedModeValue {
    return this.moveSpeedMode;
  }

  get currentHostSlot(): number {
    return this.hostSlot;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get lastActiveTimestamp(): number {
    return this.lastActivityAt;
  }

  get connectedHumanCount(): number {
    let count = 0;
    for (const seat of this.seats) {
      if (seat && !seat.isBot && seat.connected) count += 1;
    }
    return count;
  }

  get totalHumanCount(): number {
    let count = 0;
    for (const seat of this.seats) {
      if (seat && !seat.isBot) count += 1;
    }
    return count;
  }

  getSummary(): RoomSummary {
    let playerCount = 0;
    for (const seat of this.seats) {
      if (seat && (!seat.isBot || this.phase === RoomPhase.PLAYING)) {
        playerCount += 1;
      }
    }
    return {
      roomCode: this.roomCode,
      phase: this.phase,
      isPrivate: this.isPrivate,
      playerCount,
      maxPlayers: MAX_PLAYERS,
    };
  }

  hasOpenSeatForQuickPlay(
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): boolean {
    if (this.isPrivate) return false;
    if (this.phase !== RoomPhase.WAITING && this.phase !== RoomPhase.COUNTDOWN) return false;
    if (this.ammoReloadMode !== ammoReloadMode || this.moveSpeedMode !== moveSpeedMode) {
      return false;
    }
    return this.seats.some((s) => s === null);
  }

  join(
    socket: WebSocket,
    nickname: string,
    requestedBrawlerId: number,
    playerToken: string,
  ): JoinRoomResult | JoinRoomError {
    if (this.disposed) {
      return { ok: false, code: ErrorCode.ROOM_NOT_FOUND, message: 'Room no longer exists.' };
    }

    this.lastActivityAt = Date.now();
    const cleanName = sanitizeNickname(nickname);
    const brawlerId: BrawlerId = isBrawlerId(requestedBrawlerId) ? requestedBrawlerId : 0;

    // 1. Check reconnect by matching playerToken.
    if (playerToken.length > 0) {
      const existing = this.seats.find(
        (s) => s !== null && s.playerToken === playerToken && !s.isBot,
      );
      if (existing) {
        if (existing.disconnectTimer) {
          clearTimeout(existing.disconnectTimer);
          existing.disconnectTimer = null;
        }
        existing.socket = socket;
        existing.connected = true;
        existing.inputQueue.length = 0;
        existing.lastEnqueuedInputSeq = existing.lastProcessedInputSeq;
        if (this.simulation) {
          this.simulation.setBotControl(existing.slot, false);
          this.bots.delete(existing.slot);
        }
        this.sendToSeat(existing, {
          type: MessageType.WELCOME,
          roomCode: this.roomCode,
          slot: existing.slot,
          hostSlot: this.hostSlot,
          isPrivate: this.isPrivate,
          ammoReloadMode: this.ammoReloadMode,
          moveSpeedMode: this.moveSpeedMode,
          playerToken: existing.playerToken,
          serverTick: this.simulation?.serverTick ?? 0,
        });
        this.broadcastRoomState();
        return { ok: true, seat: existing, reconnected: true };
      }
    }

    // 2. Reject new players once a match is in progress or ended.
    if (this.phase === RoomPhase.PLAYING || this.phase === RoomPhase.ENDED) {
      return {
        ok: false,
        code: ErrorCode.MATCH_IN_PROGRESS,
        message: 'Match is already in progress.',
      };
    }

    // 3. Find first empty slot.
    const slot = this.seats.findIndex((s) => s === null);
    if (slot === -1) {
      return { ok: false, code: ErrorCode.ROOM_FULL, message: 'Room is full (max 6 players).' };
    }

    const token = crypto.randomBytes(12).toString('hex');
    const seat: RoomSeat = {
      slot,
      joinedOrder: this.joinCounter++,
      playerToken: token,
      nickname: cleanName,
      brawlerId,
      isBot: false,
      connected: true,
      socket,
      disconnectTimer: null,
      lastProcessedInputSeq: 0,
      lastEnqueuedInputSeq: 0,
      inputQueue: [],
      spectateSlot: null,
    };
    this.seats[slot] = seat;

    if (this.hostSlot === -1) {
      this.hostSlot = slot;
    }

    this.sendToSeat(seat, {
      type: MessageType.WELCOME,
      roomCode: this.roomCode,
      slot: seat.slot,
      hostSlot: this.hostSlot,
      isPrivate: this.isPrivate,
      ammoReloadMode: this.ammoReloadMode,
      moveSpeedMode: this.moveSpeedMode,
      playerToken: seat.playerToken,
      serverTick: 0,
    });

    if (!this.isPrivate && this.phase === RoomPhase.WAITING) {
      this.phase = RoomPhase.COUNTDOWN;
      this.countdownRemainingMs = this.config.quickPlayCountdownSec * 1000;
      this.startLoop();
    }

    // Auto-start if quick-play room hits 6 humans.
    if (!this.isPrivate && this.connectedHumanCount >= MAX_PLAYERS) {
      this.startMatch();
    } else {
      this.broadcastRoomState();
    }

    return { ok: true, seat, reconnected: false };
  }

  selectBrawler(slot: number, requestedBrawlerId: number): void {
    const seat = this.seats[slot];
    if (!seat || seat.isBot) return;
    if (this.phase !== RoomPhase.WAITING && this.phase !== RoomPhase.COUNTDOWN) return;
    if (!isBrawlerId(requestedBrawlerId)) return;
    seat.brawlerId = requestedBrawlerId;
    this.lastActivityAt = Date.now();
    this.broadcastRoomState();
  }

  setRoomSettings(
    slot: number,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): void {
    if (!this.isPrivate || this.phase !== RoomPhase.WAITING) return;
    if (slot !== this.hostSlot) {
      const seat = this.seats[slot];
      if (seat) {
        this.sendToSeat(seat, {
          type: MessageType.ERROR,
          code: ErrorCode.NOT_HOST,
          message: 'Only the room Host can change room settings.',
        });
      }
      return;
    }
    if (!isAmmoReloadMode(ammoReloadMode) || !isMoveSpeedMode(moveSpeedMode)) return;
    this.ammoReloadMode = ammoReloadMode;
    this.moveSpeedMode = moveSpeedMode;
    this.lastActivityAt = Date.now();
    this.broadcastRoomState();
  }

  requestStartMatch(slot: number): void {
    if (this.phase === RoomPhase.PLAYING || this.phase === RoomPhase.ENDED) {
      // Idempotent no-op for duplicate START_MATCH clicks.
      return;
    }
    if (slot !== this.hostSlot) {
      const seat = this.seats[slot];
      if (seat) {
        this.sendToSeat(seat, {
          type: MessageType.ERROR,
          code: ErrorCode.NOT_HOST,
          message: 'Only the room Host can start the match.',
        });
      }
      return;
    }
    this.startMatch();
  }

  handleInput(slot: number, input: PlayerInputMessage): void {
    if (this.phase !== RoomPhase.PLAYING || !this.simulation) return;
    const seat = this.seats[slot];
    if (!seat || seat.isBot) return;
    this.lastActivityAt = Date.now();
    if (input.inputSeq <= seat.lastEnqueuedInputSeq) {
      return;
    }
    seat.lastEnqueuedInputSeq = input.inputSeq;
    seat.inputQueue.push({
      type: MessageType.PLAYER_INPUT,
      inputSeq: input.inputSeq,
      moveX: input.moveX,
      moveY: input.moveY,
      aimAngle: input.aimAngle,
      aimRangeRatio: input.aimRangeRatio,
      flags: input.flags,
    });
    while (seat.inputQueue.length > MAX_INPUT_QUEUE) {
      const dropped = seat.inputQueue.shift();
      const head = seat.inputQueue[0];
      if (dropped && head) {
        seat.inputQueue[0] = {
          ...head,
          flags: head.flags | dropped.flags,
        };
      }
    }
  }

  setSpectateTarget(slot: number, targetSlot: number): void {
    const seat = this.seats[slot];
    if (!seat || seat.isBot) return;
    seat.spectateSlot = targetSlot;
  }

  leave(slot: number, explicit: boolean): void {
    const seat = this.seats[slot];
    if (!seat || this.disposed) return;
    this.lastActivityAt = Date.now();

    if (seat.disconnectTimer) {
      clearTimeout(seat.disconnectTimer);
      seat.disconnectTimer = null;
    }
    seat.socket = null;
    seat.connected = false;
    seat.inputQueue.length = 0;

    if (this.phase === RoomPhase.WAITING || this.phase === RoomPhase.COUNTDOWN) {
      this.seats[slot] = null;
      this.transferHostIfNeeded(slot);
      if (this.totalHumanCount === 0) {
        this.dispose();
        return;
      }
      this.broadcastRoomState();
      return;
    }

    if (this.phase === RoomPhase.PLAYING) {
      if (explicit) {
        this.convertSeatToBot(seat);
        if (this.hostSlot === slot) {
          this.transferHostIfNeeded(slot);
        }
        if (this.connectedHumanCount === 0) {
          this.dispose();
          return;
        }
        this.broadcastRoomState();
        return;
      }

      // Unexpected disconnect: grant 10-second reconnect grace period.
      seat.disconnectTimer = setTimeout(() => {
        seat.disconnectTimer = null;
        if (this.disposed) return;
        if (!seat.connected) {
          this.convertSeatToBot(seat);
          if (this.hostSlot === seat.slot) {
            this.transferHostIfNeeded(seat.slot);
          }
          if (this.connectedHumanCount === 0 && !this.hasPendingReconnect()) {
            this.dispose();
            return;
          }
          this.broadcastRoomState();
        }
      }, this.config.reconnectGraceMs);

      // Immediately dispose if zero humans connected AND zero pending reconnects.
      if (this.connectedHumanCount === 0 && !this.hasPendingReconnect()) {
        this.dispose();
        return;
      }
      this.broadcastRoomState();
      return;
    }

    // ENDED phase: clean up immediately when last human leaves.
    this.seats[slot] = null;
    if (this.connectedHumanCount === 0) {
      this.dispose();
    }
  }

  private hasPendingReconnect(): boolean {
    return this.seats.some(
      (s) => s !== null && !s.isBot && !s.connected && s.disconnectTimer !== null,
    );
  }

  private convertSeatToBot(seat: RoomSeat): void {
    seat.isBot = true;
    seat.connected = true;
    seat.inputQueue.length = 0;
    if (this.simulation) {
      const entity = this.simulation.findBrawler(seat.slot);
      if (entity) {
        entity.isBot = true;
        if (entity.alive && !this.bots.has(seat.slot)) {
          this.bots.set(
            seat.slot,
            new BotController(this.simulation, entity, Date.now() + seat.slot),
          );
        }
      }
    }
  }

  private transferHostIfNeeded(leavingSlot: number): void {
    if (this.hostSlot !== leavingSlot) return;
    let candidate: RoomSeat | null = null;
    for (const s of this.seats) {
      if (!s || s.isBot || s.slot === leavingSlot) continue;
      if (!candidate || s.joinedOrder < candidate.joinedOrder) {
        candidate = s;
      }
    }
    this.hostSlot = candidate ? candidate.slot : -1;
  }

  private startMatch(): void {
    if (this.phase === RoomPhase.PLAYING || this.phase === RoomPhase.ENDED) return;
    this.phase = RoomPhase.PLAYING;
    this.lastActivityAt = Date.now();

    // Fill unoccupied slots with Bots.
    const participants = [];
    for (let slot = 0; slot < MAX_PLAYERS; slot++) {
      let seat = this.seats[slot];
      if (!seat) {
        const brawlerId = (slot % 6) as BrawlerId;
        const cfg = getBrawlerConfig(brawlerId);
        seat = {
          slot,
          joinedOrder: this.joinCounter++,
          playerToken: '',
          nickname: BOT_NAMES[slot] ?? `Bot-${cfg.displayName}`,
          brawlerId,
          isBot: true,
          connected: true,
          socket: null,
          disconnectTimer: null,
          lastProcessedInputSeq: 0,
          lastEnqueuedInputSeq: 0,
          inputQueue: [],
          spectateSlot: null,
        };
        this.seats[slot] = seat;
      }
      participants.push({
        slot: seat.slot,
        brawlerId: seat.brawlerId,
        isBot: seat.isBot,
        nickname: seat.nickname,
      });
    }

    this.simulation = new MatchSimulation(participants, {
      seed: Date.now() ^ (Math.random() * 0xffffffff),
      ammoReloadMode: this.ammoReloadMode,
      moveSpeedMode: this.moveSpeedMode,
      onEvent: (event) => {
        this.broadcastMatchEvent(event);
      },
    });

    this.bots.clear();
    for (const b of this.simulation.brawlers) {
      if (b.isBot) {
        this.bots.set(b.slot, new BotController(this.simulation, b, Date.now() + b.slot * 97));
      }
    }

    this.broadcastRoomState();
    this.startLoop();
  }

  private startLoop(): void {
    if (this.tickTimer !== null) return;
    const intervalMs = 1000 / SIM_TICK_RATE;
    let nextTickAt = Date.now() + intervalMs;
    const schedule = (): void => {
      const delay = Math.max(0, nextTickAt - Date.now());
      this.tickTimer = setTimeout(() => {
        this.tickTimer = null;
        if (this.disposed) return;
        this.onTick(intervalMs);
        if (
          !this.disposed &&
          (this.phase === RoomPhase.COUNTDOWN || this.phase === RoomPhase.PLAYING)
        ) {
          nextTickAt += intervalMs;
          const now = Date.now();
          if (nextTickAt < now - intervalMs * 2) {
            nextTickAt = now + intervalMs;
          }
          schedule();
        }
      }, delay);
    };
    schedule();
  }

  private stopLoop(): void {
    if (this.tickTimer !== null) {
      clearTimeout(this.tickTimer);
      this.tickTimer = null;
    }
  }

  private onTick(intervalMs: number): void {
    if (this.disposed) return;

    if (this.phase === RoomPhase.COUNTDOWN) {
      const prevSec = Math.ceil(this.countdownRemainingMs / 1000);
      this.countdownRemainingMs -= intervalMs;
      const nextSec = Math.ceil(Math.max(0, this.countdownRemainingMs) / 1000);
      if (this.countdownRemainingMs <= 0) {
        this.startMatch();
      } else if (nextSec !== prevSec) {
        this.broadcastRoomState();
      }
      return;
    }

    if (this.phase === RoomPhase.PLAYING && this.simulation) {
      // Drain at most one queued input per human seat per tick so short taps are never overwritten.
      for (const seat of this.seats) {
        if (!seat || seat.isBot || seat.inputQueue.length === 0) continue;
        const next = seat.inputQueue.shift();
        if (!next) continue;
        seat.lastProcessedInputSeq = next.inputSeq;
        this.simulation.submitInput(seat.slot, {
          moveX: next.moveX,
          moveY: next.moveY,
          aimAngle: next.aimAngle,
          aimRangeRatio: next.aimRangeRatio,
          flags: next.flags,
          inputSeq: next.inputSeq,
        });
      }

      // Run Bot FSM controllers.
      for (const bot of this.bots.values()) {
        const input = bot.update(SIM_DT);
        this.simulation.submitInput(bot.slot, input);
      }

      this.simulation.step(SIM_DT);

      // Per-client Bush visibility culling snapshot encoding.
      const seq = this.nextSeq();
      for (const seat of this.seats) {
        if (!seat || seat.isBot || !seat.connected || !seat.socket) continue;
        const viewerSlot = this.resolveViewerSlot(seat);
        const snap = this.simulation.toSnapshotForViewer(viewerSlot, seat.lastProcessedInputSeq);
        const bytes = encodePacket(snap, seq, this.writer);
        if (seat.socket.readyState === 1) {
          seat.socket.send(bytes);
        }
      }

      if (this.simulation.isEnded) {
        this.phase = RoomPhase.ENDED;
        this.stopLoop();
        const rankings = this.simulation.getRankings();
        this.broadcast({
          type: MessageType.MATCH_END,
          rankings,
        });
        this.broadcastRoomState();
      }
    }
  }

  private resolveViewerSlot(seat: RoomSeat): number {
    if (!this.simulation) return seat.slot;
    const own = this.simulation.findBrawler(seat.slot);
    if (own && own.alive) return seat.slot;
    if (seat.spectateSlot !== null) {
      const target = this.simulation.findBrawler(seat.spectateSlot);
      if (target && target.alive) return target.slot;
    }
    return seat.slot;
  }

  private broadcastMatchEvent(event: MatchEventMessage): void {
    this.broadcast(event);
  }

  private broadcastRoomState(): void {
    const members: RoomMemberInfo[] = [];
    for (const s of this.seats) {
      if (!s) continue;
      members.push({
        slot: s.slot,
        brawlerId: s.brawlerId,
        isBot: s.isBot,
        isHost: s.slot === this.hostSlot,
        connected: s.connected,
        nickname: s.nickname,
      });
    }
    this.broadcast({
      type: MessageType.ROOM_STATE,
      roomCode: this.roomCode,
      phase: this.phase,
      hostSlot: this.hostSlot,
      isPrivate: this.isPrivate,
      ammoReloadMode: this.ammoReloadMode,
      moveSpeedMode: this.moveSpeedMode,
      countdownSec: Math.max(0, Math.ceil(this.countdownRemainingMs / 1000)),
      members,
    });
  }

  private broadcast(message: ProtocolMessage): void {
    const seq = this.nextSeq();
    const bytes = encodePacket(message, seq, this.writer);
    for (const seat of this.seats) {
      if (!seat || seat.isBot || !seat.connected || !seat.socket) continue;
      if (seat.socket.readyState === 1) {
        seat.socket.send(bytes);
      }
    }
  }

  private sendToSeat(seat: RoomSeat, message: ProtocolMessage): void {
    if (!seat.socket || seat.socket.readyState !== 1) return;
    const bytes = encodePacket(message, this.nextSeq(), this.writer);
    seat.socket.send(bytes);
  }

  private nextSeq(): number {
    this.seqCounter = (this.seqCounter + 1) & 0xffff;
    return this.seqCounter;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    for (const seat of this.seats) {
      if (seat?.disconnectTimer) {
        clearTimeout(seat.disconnectTimer);
        seat.disconnectTimer = null;
      }
      if (seat) {
        seat.socket = null;
      }
    }
    this.bots.clear();
    this.simulation = null;
    this.onDispose(this.roomCode);
  }
}

function sanitizeNickname(raw: string): string {
  const trimmed = raw.trim().slice(0, 16);
  return trimmed.length > 0 ? trimmed : 'Player';
}
