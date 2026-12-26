import {
  AmmoReloadMode,
  type AmmoReloadModeValue,
  DEFAULT_MOVE_SPEED_MODE,
  type MoveSpeedModeValue,
  RoomPhase,
  type RoomSummary,
} from '@pawbrawl/protocol';
import type { ServerConfig } from './config.js';
import { Room } from './Room.js';

// Unambiguous uppercase alphanumeric characters (excludes 0/O, 1/I).
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateRoomCode(existing: ReadonlyMap<string, Room>): string {
  for (let attempt = 0; attempt < 100; attempt++) {
    let code = '';
    for (let i = 0; i < 4; i++) {
      const idx = Math.floor(Math.random() * CODE_ALPHABET.length);
      code += CODE_ALPHABET[idx] ?? 'A';
    }
    if (!existing.has(code)) {
      return code;
    }
  }
  return `R${Date.now().toString(36).slice(-3).toUpperCase()}`;
}

export class RoomManager {
  private readonly rooms = new Map<string, Room>();
  private readonly config: ServerConfig;
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor(config: ServerConfig) {
    this.config = config;
    this.cleanupInterval = setInterval(() => {
      this.cleanupIdleRooms();
    }, 30_000);
    // Avoid blocking Node process exit solely for idle room sweeps.
    this.cleanupInterval.unref();
  }

  get activeRoomCount(): number {
    return this.rooms.size;
  }

  get connectedPlayerCount(): number {
    let total = 0;
    for (const room of this.rooms.values()) {
      total += room.connectedHumanCount;
    }
    return total;
  }

  getRoom(roomCode: string): Room | undefined {
    return this.rooms.get(roomCode.toUpperCase());
  }

  listSummaries(): RoomSummary[] {
    const out: RoomSummary[] = [];
    for (const room of this.rooms.values()) {
      if (!room.isPrivate) {
        out.push(room.getSummary());
      }
    }
    return out;
  }

  findOrCreateQuickPlayRoom(
    ammoReloadMode: AmmoReloadModeValue = AmmoReloadMode.PER_SLOT,
    moveSpeedMode: MoveSpeedModeValue = DEFAULT_MOVE_SPEED_MODE,
  ): Room | null {
    for (const room of this.rooms.values()) {
      if (room.hasOpenSeatForQuickPlay(ammoReloadMode, moveSpeedMode)) {
        return room;
      }
    }
    return this.createRoom(false, ammoReloadMode, moveSpeedMode);
  }

  createPrivateRoom(
    ammoReloadMode: AmmoReloadModeValue = AmmoReloadMode.PER_SLOT,
    moveSpeedMode: MoveSpeedModeValue = DEFAULT_MOVE_SPEED_MODE,
  ): Room | null {
    return this.createRoom(true, ammoReloadMode, moveSpeedMode);
  }

  private createRoom(
    isPrivate: boolean,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): Room | null {
    if (this.rooms.size >= this.config.maxRooms) {
      return null;
    }
    const code = generateRoomCode(this.rooms);
    const room = new Room(
      code,
      isPrivate,
      ammoReloadMode,
      moveSpeedMode,
      this.config,
      (disposedCode) => {
        this.rooms.delete(disposedCode);
      },
    );
    this.rooms.set(code, room);
    return room;
  }

  cleanupIdleRooms(): void {
    const now = Date.now();
    for (const room of Array.from(this.rooms.values())) {
      const idleMs = now - room.lastActiveTimestamp;
      if (
        (room.currentPhase === RoomPhase.WAITING || room.currentPhase === RoomPhase.ENDED) &&
        idleMs > this.config.idleRoomTimeoutMs
      ) {
        room.dispose();
      }
    }
  }

  disposeAll(): void {
    if (this.cleanupInterval !== null) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    for (const room of Array.from(this.rooms.values())) {
      room.dispose();
    }
    this.rooms.clear();
  }
}
