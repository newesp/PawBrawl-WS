export const PROTOCOL_MAGIC = 0x5042; // 'PB'
export const PROTOCOL_VERSION = 1;
export const HEADER_BYTE_LENGTH = 9;
export const MAX_PAYLOAD_BYTES = 4096;

export const COORD_SCALE = 10;
export const ANGLE_SCALE = 1000;
export const AMMO_SCALE = 10;
export const MAX_AMMO = 6;
export const AIM_RANGE_SCALE = 255;
export const RELOAD_PROGRESS_SCALE = 255;

export const AmmoReloadMode = {
  PER_SLOT: 0,
  MAGAZINE: 1,
} as const;

export type AmmoReloadModeValue = (typeof AmmoReloadMode)[keyof typeof AmmoReloadMode];

export function isAmmoReloadMode(value: unknown): value is AmmoReloadModeValue {
  return value === AmmoReloadMode.PER_SLOT || value === AmmoReloadMode.MAGAZINE;
}

export const MoveSpeedMode = {
  SLOW: 0,
  MEDIUM: 1,
  FAST: 2,
} as const;

export type MoveSpeedModeValue = (typeof MoveSpeedMode)[keyof typeof MoveSpeedMode];

export const DEFAULT_MOVE_SPEED_MODE: MoveSpeedModeValue = MoveSpeedMode.MEDIUM;

export const MOVE_SPEED_MULTIPLIERS: Readonly<Record<MoveSpeedModeValue, number>> = {
  [MoveSpeedMode.SLOW]: 0.6,
  [MoveSpeedMode.MEDIUM]: 0.8,
  [MoveSpeedMode.FAST]: 1.0,
};

export function isMoveSpeedMode(value: unknown): value is MoveSpeedModeValue {
  return (
    value === MoveSpeedMode.SLOW || value === MoveSpeedMode.MEDIUM || value === MoveSpeedMode.FAST
  );
}

export function getMoveSpeedMultiplier(mode: MoveSpeedModeValue): number {
  return MOVE_SPEED_MULTIPLIERS[mode];
}

export const MessageType = {
  // Client -> Server
  JOIN_ROOM: 0x01,
  SELECT_BRAWLER: 0x02,
  START_MATCH: 0x03,
  PLAYER_INPUT: 0x04,
  PING: 0x05,
  LEAVE_ROOM: 0x06,
  SPECTATE_TARGET: 0x07,
  SET_ROOM_SETTINGS: 0x08,

  // Server -> Client
  WELCOME: 0x81,
  ROOM_STATE: 0x82,
  SNAPSHOT: 0x83,
  MATCH_EVENT: 0x84,
  MATCH_END: 0x85,
  PONG: 0x86,
  ERROR: 0x87,
} as const;

export type MessageTypeValue = (typeof MessageType)[keyof typeof MessageType];

const MESSAGE_TYPE_NAMES: Readonly<Record<number, string>> = {
  [MessageType.JOIN_ROOM]: 'JOIN_ROOM',
  [MessageType.SELECT_BRAWLER]: 'SELECT_BRAWLER',
  [MessageType.START_MATCH]: 'START_MATCH',
  [MessageType.PLAYER_INPUT]: 'PLAYER_INPUT',
  [MessageType.PING]: 'PING',
  [MessageType.LEAVE_ROOM]: 'LEAVE_ROOM',
  [MessageType.SPECTATE_TARGET]: 'SPECTATE_TARGET',
  [MessageType.SET_ROOM_SETTINGS]: 'SET_ROOM_SETTINGS',
  [MessageType.WELCOME]: 'WELCOME',
  [MessageType.ROOM_STATE]: 'ROOM_STATE',
  [MessageType.SNAPSHOT]: 'SNAPSHOT',
  [MessageType.MATCH_EVENT]: 'MATCH_EVENT',
  [MessageType.MATCH_END]: 'MATCH_END',
  [MessageType.PONG]: 'PONG',
  [MessageType.ERROR]: 'ERROR',
};

export function getMessageTypeName(msgType: number): string {
  return MESSAGE_TYPE_NAMES[msgType] ?? `UNKNOWN(0x${msgType.toString(16)})`;
}

export const ErrorCode = {
  ROOM_NOT_FOUND: 1,
  ROOM_FULL: 2,
  MATCH_IN_PROGRESS: 3,
  NOT_HOST: 4,
  INVALID_PACKET: 5,
  RATE_LIMITED: 6,
  SERVER_CAPACITY_FULL: 7,
  INVALID_TOKEN: 8,
} as const;

export type ErrorCodeValue = (typeof ErrorCode)[keyof typeof ErrorCode];

export const RoomPhase = {
  WAITING: 0,
  COUNTDOWN: 1,
  PLAYING: 2,
  ENDED: 3,
} as const;

export type RoomPhaseValue = (typeof RoomPhase)[keyof typeof RoomPhase];

export const MatchEventType = {
  DAMAGE: 1,
  KILL: 2,
  CRATE_BROKEN: 3,
  CUBE_PICKED: 4,
  SUPER_USED: 5,
  WALL_DESTROYED: 6,
  AMMO_RELOADED: 7,
} as const;

export type MatchEventTypeValue = (typeof MatchEventType)[keyof typeof MatchEventType];

export const InputFlags = {
  NONE: 0,
  FIRE: 1 << 0,
  SUPER: 1 << 1,
  AUTO_AIM: 1 << 2,
  RELOAD: 1 << 3,
} as const;

export const BrawlerStateFlags = {
  NONE: 0,
  ALIVE: 1 << 0,
  IN_BUSH: 1 << 1,
  IS_BOT: 1 << 2,
  SHIELD: 1 << 3,
  SLOWED: 1 << 4,
  DASHING: 1 << 5,
  HIT_FLASH: 1 << 6,
  REVEALED: 1 << 7,
} as const;

export const ProjectileFlags = {
  NONE: 0,
  LOBBED: 1 << 0,
  SUPER: 1 << 1,
  PIERCING: 1 << 2,
} as const;
