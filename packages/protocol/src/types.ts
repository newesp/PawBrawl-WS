import type {
  AmmoReloadModeValue,
  ErrorCodeValue,
  MatchEventTypeValue,
  MessageType,
  MoveSpeedModeValue,
  RoomPhaseValue,
} from './constants.js';

export interface RoomMemberInfo {
  readonly slot: number;
  readonly brawlerId: number;
  readonly isBot: boolean;
  readonly isHost: boolean;
  readonly connected: boolean;
  readonly nickname: string;
}

export interface SnapshotBrawler {
  readonly slot: number;
  readonly brawlerId: number;
  readonly x: number;
  readonly y: number;
  readonly aimAngle: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly ammo: number; // 0..3.0
  readonly reloadProgress: number; // 0..1, 0 when not reloading
  readonly superCharge: number; // 0..100
  readonly powerCubes: number;
  readonly flags: number;
}

export interface SnapshotProjectile {
  readonly id: number;
  readonly ownerSlot: number;
  readonly brawlerId: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly z: number; // elevation for lobbed bombs
  readonly flags: number;
}

export interface SnapshotCrate {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
  readonly maxHp: number;
}

export interface SnapshotCube {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

export interface MatchRankingEntry {
  readonly slot: number;
  readonly rank: number;
  readonly kills: number;
  readonly damageDealt: number;
  readonly powerCubes: number;
  readonly brawlerId: number;
  readonly isBot: boolean;
  readonly nickname: string;
}

// Client -> Server messages

export interface JoinRoomMessage {
  readonly type: typeof MessageType.JOIN_ROOM;
  readonly roomCode: string;
  readonly nickname: string;
  readonly brawlerId: number;
  readonly playerToken: string;
}

export interface SelectBrawlerMessage {
  readonly type: typeof MessageType.SELECT_BRAWLER;
  readonly brawlerId: number;
}

export interface StartMatchMessage {
  readonly type: typeof MessageType.START_MATCH;
}

export interface PlayerInputMessage {
  readonly type: typeof MessageType.PLAYER_INPUT;
  readonly inputSeq: number;
  readonly moveX: number; // -1..1
  readonly moveY: number; // -1..1
  readonly aimAngle: number; // radians
  readonly aimRangeRatio: number; // 0..1
  readonly flags: number;
}

export interface PingMessage {
  readonly type: typeof MessageType.PING;
  readonly clientTimeMs: number;
}

export interface LeaveRoomMessage {
  readonly type: typeof MessageType.LEAVE_ROOM;
}

export interface SpectateTargetMessage {
  readonly type: typeof MessageType.SPECTATE_TARGET;
  readonly targetSlot: number;
}

export interface SetRoomSettingsMessage {
  readonly type: typeof MessageType.SET_ROOM_SETTINGS;
  readonly ammoReloadMode: AmmoReloadModeValue;
  readonly moveSpeedMode: MoveSpeedModeValue;
}

export type ClientMessage =
  | JoinRoomMessage
  | SelectBrawlerMessage
  | StartMatchMessage
  | PlayerInputMessage
  | PingMessage
  | LeaveRoomMessage
  | SpectateTargetMessage
  | SetRoomSettingsMessage;

// Server -> Client messages

export interface WelcomeMessage {
  readonly type: typeof MessageType.WELCOME;
  readonly roomCode: string;
  readonly slot: number;
  readonly hostSlot: number;
  readonly isPrivate: boolean;
  readonly ammoReloadMode: AmmoReloadModeValue;
  readonly moveSpeedMode: MoveSpeedModeValue;
  readonly playerToken: string;
  readonly serverTick: number;
}

export interface RoomStateMessage {
  readonly type: typeof MessageType.ROOM_STATE;
  readonly roomCode: string;
  readonly phase: RoomPhaseValue;
  readonly hostSlot: number;
  readonly isPrivate: boolean;
  readonly ammoReloadMode: AmmoReloadModeValue;
  readonly moveSpeedMode: MoveSpeedModeValue;
  readonly countdownSec: number;
  readonly members: readonly RoomMemberInfo[];
}

export interface SnapshotMessage {
  readonly type: typeof MessageType.SNAPSHOT;
  readonly serverTick: number;
  readonly lastProcessedInputSeq: number;
  readonly poisonRadius: number;
  readonly remainingSec: number;
  readonly aliveCount: number;
  readonly brawlers: readonly SnapshotBrawler[];
  readonly projectiles: readonly SnapshotProjectile[];
  readonly crates: readonly SnapshotCrate[];
  readonly cubes: readonly SnapshotCube[];
}

export interface MatchEventMessage {
  readonly type: typeof MessageType.MATCH_EVENT;
  readonly eventType: MatchEventTypeValue;
  readonly sourceSlot: number;
  readonly targetSlot: number;
  readonly x: number;
  readonly y: number;
  readonly value: number;
}

export interface MatchEndMessage {
  readonly type: typeof MessageType.MATCH_END;
  readonly rankings: readonly MatchRankingEntry[];
}

export interface PongMessage {
  readonly type: typeof MessageType.PONG;
  readonly clientTimeMs: number;
  readonly serverTimeMs: number;
}

export interface ErrorMessage {
  readonly type: typeof MessageType.ERROR;
  readonly code: ErrorCodeValue;
  readonly message: string;
}

export type ServerMessage =
  | WelcomeMessage
  | RoomStateMessage
  | SnapshotMessage
  | MatchEventMessage
  | MatchEndMessage
  | PongMessage
  | ErrorMessage;

export type ProtocolMessage = ClientMessage | ServerMessage;

export interface DecodedPacket<T extends ProtocolMessage = ProtocolMessage> {
  readonly version: number;
  readonly msgType: number;
  readonly seq: number;
  readonly payloadLength: number;
  readonly totalBytes: number;
  readonly message: T;
}

export interface PacketInspection {
  readonly valid: boolean;
  readonly version: number;
  readonly msgType: number;
  readonly msgName: string;
  readonly seq: number;
  readonly payloadLength: number;
  readonly totalBytes: number;
  readonly hexPreview: string;
  readonly error?: string;
}

// HTTP REST DTOs

export interface HealthResponse {
  readonly status: 'ok';
  readonly uptimeSec: number;
  readonly activeRooms: number;
  readonly connectedPlayers: number;
  readonly protocolVersion: number;
  readonly timestamp: number;
}

export interface RoomSummary {
  readonly roomCode: string;
  readonly phase: RoomPhaseValue;
  readonly isPrivate: boolean;
  readonly playerCount: number;
  readonly maxPlayers: number;
}

export interface MatchmakeRequest {
  readonly ammoReloadMode?: AmmoReloadModeValue;
  readonly moveSpeedMode?: MoveSpeedModeValue;
}

export interface MatchmakeResponse {
  readonly roomCode: string;
  readonly isPrivate: false;
  readonly wsPath: string;
  readonly ammoReloadMode: AmmoReloadModeValue;
  readonly moveSpeedMode: MoveSpeedModeValue;
}

export interface CreateRoomRequest {
  readonly ammoReloadMode?: AmmoReloadModeValue;
  readonly moveSpeedMode?: MoveSpeedModeValue;
}

export interface CreateRoomResponse {
  readonly roomCode: string;
  readonly isPrivate: true;
  readonly wsPath: string;
  readonly ammoReloadMode: AmmoReloadModeValue;
  readonly moveSpeedMode: MoveSpeedModeValue;
}
