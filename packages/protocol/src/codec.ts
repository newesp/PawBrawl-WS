import {
  AIM_RANGE_SCALE,
  AMMO_SCALE,
  ANGLE_SCALE,
  COORD_SCALE,
  type ErrorCodeValue,
  HEADER_BYTE_LENGTH,
  MAX_AMMO,
  MAX_PAYLOAD_BYTES,
  type MatchEventTypeValue,
  MessageType,
  PROTOCOL_MAGIC,
  PROTOCOL_VERSION,
  RELOAD_PROGRESS_SCALE,
  type RoomPhaseValue,
  getMessageTypeName,
  isAmmoReloadMode,
  isMoveSpeedMode,
} from './constants.js';
import { BinaryReader, BinaryWriter, ProtocolDecodeError } from './reader-writer.js';
import type {
  DecodedPacket,
  MatchRankingEntry,
  PacketInspection,
  ProtocolMessage,
  RoomMemberInfo,
  SnapshotBrawler,
  SnapshotCrate,
  SnapshotCube,
  SnapshotProjectile,
} from './types.js';

function quantizeCoord(value: number): number {
  return Math.round(value * COORD_SCALE);
}

function dequantizeCoord(value: number): number {
  return value / COORD_SCALE;
}

function quantizeAngle(radians: number): number {
  // Normalize into [-PI, PI] before scaling by 1000 so it fits in Int16.
  let a = radians;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return Math.round(a * ANGLE_SCALE);
}

function dequantizeAngle(value: number): number {
  return value / ANGLE_SCALE;
}

export function computeChecksum(bytes: Uint8Array): number {
  // CRC-8 (polynomial 0x07) over header bytes [0..7] and payload bytes [9..end].
  let crc = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    if (i === 8) {
      continue;
    }
    const byte = bytes[i];
    if (byte === undefined) {
      continue;
    }
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      if ((crc & 0x80) !== 0) {
        crc = ((crc << 1) ^ 0x07) & 0xff;
      } else {
        crc = (crc << 1) & 0xff;
      }
    }
  }
  return crc;
}

function toUint8Array(input: ArrayBuffer | Uint8Array): Uint8Array {
  if (input instanceof Uint8Array) {
    return input;
  }
  return new Uint8Array(input);
}

export function encodePacket(
  message: ProtocolMessage,
  seq: number,
  reusableWriter?: BinaryWriter,
): Uint8Array {
  const writer = reusableWriter ?? new BinaryWriter();
  writer.reset();

  // Reserve 9-byte fixed header: magic(2), version(1), msgType(1), seq(2), length(2), checksum(1)
  writer.writeUint16(PROTOCOL_MAGIC);
  writer.writeUint8(PROTOCOL_VERSION);
  writer.writeUint8(message.type);
  writer.writeUint16(seq & 0xffff);
  writer.writeUint16(0); // placeholder for payloadLength
  writer.writeUint8(0); // placeholder for checksum

  switch (message.type) {
    case MessageType.JOIN_ROOM:
      writer.writeString(message.roomCode, 12);
      writer.writeString(message.nickname, 32);
      writer.writeUint8(message.brawlerId);
      writer.writeString(message.playerToken, 64);
      break;
    case MessageType.SELECT_BRAWLER:
      writer.writeUint8(message.brawlerId);
      break;
    case MessageType.START_MATCH:
    case MessageType.LEAVE_ROOM:
      break;
    case MessageType.PLAYER_INPUT: {
      const clampedAimRange = Number.isFinite(message.aimRangeRatio)
        ? Math.max(0, Math.min(1, message.aimRangeRatio))
        : 1;
      writer.writeUint32(message.inputSeq);
      writer.writeInt8(Math.round(Math.max(-1, Math.min(1, message.moveX)) * 100));
      writer.writeInt8(Math.round(Math.max(-1, Math.min(1, message.moveY)) * 100));
      writer.writeInt16(quantizeAngle(message.aimAngle));
      writer.writeUint8(Math.round(clampedAimRange * AIM_RANGE_SCALE));
      writer.writeUint8(message.flags);
      break;
    }
    case MessageType.PING:
      writer.writeUint32(message.clientTimeMs >>> 0);
      break;
    case MessageType.SPECTATE_TARGET:
      writer.writeUint8(message.targetSlot);
      break;
    case MessageType.SET_ROOM_SETTINGS:
      writer.writeUint8(message.ammoReloadMode);
      writer.writeUint8(message.moveSpeedMode);
      break;
    case MessageType.WELCOME:
      writer.writeString(message.roomCode, 12);
      writer.writeUint8(message.slot);
      writer.writeUint8(message.hostSlot);
      writer.writeUint8(message.isPrivate ? 1 : 0);
      writer.writeUint8(message.ammoReloadMode);
      writer.writeUint8(message.moveSpeedMode);
      writer.writeString(message.playerToken, 64);
      writer.writeUint32(message.serverTick);
      break;
    case MessageType.ROOM_STATE:
      writer.writeString(message.roomCode, 12);
      writer.writeUint8(message.phase);
      writer.writeUint8(message.hostSlot);
      writer.writeUint8(message.isPrivate ? 1 : 0);
      writer.writeUint8(message.ammoReloadMode);
      writer.writeUint8(message.moveSpeedMode);
      writer.writeUint8(message.countdownSec);
      writer.writeUint8(message.members.length);
      for (let i = 0; i < message.members.length; i++) {
        const m = message.members[i];
        if (!m) continue;
        writer.writeUint8(m.slot);
        writer.writeUint8(m.brawlerId);
        const memberFlags = (m.isBot ? 1 : 0) | (m.isHost ? 2 : 0) | (m.connected ? 4 : 0);
        writer.writeUint8(memberFlags);
        writer.writeString(m.nickname, 32);
      }
      break;
    case MessageType.SNAPSHOT:
      writer.writeUint32(message.serverTick);
      writer.writeUint32(message.lastProcessedInputSeq);
      writer.writeUint16(quantizeCoord(Math.max(0, message.poisonRadius)));
      writer.writeUint8(Math.max(0, Math.min(255, Math.ceil(message.remainingSec))));
      writer.writeUint8(message.aliveCount);

      writer.writeUint8(message.brawlers.length);
      for (let i = 0; i < message.brawlers.length; i++) {
        const b = message.brawlers[i];
        if (!b) continue;
        writer.writeUint8(b.slot);
        writer.writeUint8(b.brawlerId);
        writer.writeInt16(quantizeCoord(b.x));
        writer.writeInt16(quantizeCoord(b.y));
        writer.writeInt16(quantizeAngle(b.aimAngle));
        writer.writeUint16(b.hp);
        writer.writeUint16(b.maxHp);
        writer.writeUint8(
          Math.max(0, Math.min(MAX_AMMO * AMMO_SCALE, Math.round(b.ammo * AMMO_SCALE))),
        );
        const clampedReload = Number.isFinite(b.reloadProgress)
          ? Math.max(0, Math.min(1, b.reloadProgress))
          : 0;
        writer.writeUint8(Math.round(clampedReload * RELOAD_PROGRESS_SCALE));
        writer.writeUint8(Math.max(0, Math.min(100, Math.round(b.superCharge))));
        writer.writeUint8(b.powerCubes);
        writer.writeUint8(b.flags);
      }

      writer.writeUint8(message.projectiles.length);
      for (let i = 0; i < message.projectiles.length; i++) {
        const p = message.projectiles[i];
        if (!p) continue;
        writer.writeUint16(p.id);
        writer.writeUint8(p.ownerSlot);
        writer.writeUint8(p.brawlerId);
        writer.writeInt16(quantizeCoord(p.x));
        writer.writeInt16(quantizeCoord(p.y));
        writer.writeInt16(Math.round(p.vx));
        writer.writeInt16(Math.round(p.vy));
        writer.writeUint8(Math.max(0, Math.min(255, Math.round(p.z))));
        writer.writeUint8(p.flags);
      }

      writer.writeUint8(message.crates.length);
      for (let i = 0; i < message.crates.length; i++) {
        const c = message.crates[i];
        if (!c) continue;
        writer.writeUint16(c.id);
        writer.writeInt16(quantizeCoord(c.x));
        writer.writeInt16(quantizeCoord(c.y));
        writer.writeUint16(c.hp);
        writer.writeUint16(c.maxHp);
      }

      writer.writeUint8(message.cubes.length);
      for (let i = 0; i < message.cubes.length; i++) {
        const cube = message.cubes[i];
        if (!cube) continue;
        writer.writeUint16(cube.id);
        writer.writeInt16(quantizeCoord(cube.x));
        writer.writeInt16(quantizeCoord(cube.y));
      }
      break;
    case MessageType.MATCH_EVENT:
      writer.writeUint8(message.eventType);
      writer.writeUint8(message.sourceSlot);
      writer.writeUint8(message.targetSlot);
      writer.writeInt16(quantizeCoord(message.x));
      writer.writeInt16(quantizeCoord(message.y));
      writer.writeUint16(message.value);
      break;
    case MessageType.MATCH_END:
      writer.writeUint8(message.rankings.length);
      for (let i = 0; i < message.rankings.length; i++) {
        const r = message.rankings[i];
        if (!r) continue;
        writer.writeUint8(r.slot);
        writer.writeUint8(r.rank);
        writer.writeUint8(r.kills);
        writer.writeUint16(Math.min(65535, Math.round(r.damageDealt)));
        writer.writeUint8(r.powerCubes);
        writer.writeUint8(r.brawlerId);
        writer.writeUint8(r.isBot ? 1 : 0);
        writer.writeString(r.nickname, 32);
      }
      break;
    case MessageType.PONG:
      writer.writeUint32(message.clientTimeMs >>> 0);
      writer.writeUint32(message.serverTimeMs >>> 0);
      break;
    case MessageType.ERROR:
      writer.writeUint8(message.code);
      writer.writeString(message.message, 128);
      break;
    default: {
      const _exhaustive: never = message;
      throw new Error(`Unsupported message type: ${String(_exhaustive)}`);
    }
  }

  const payloadLength = writer.length - HEADER_BYTE_LENGTH;
  if (payloadLength > MAX_PAYLOAD_BYTES) {
    throw new Error(`Encoded payload exceeds MAX_PAYLOAD_BYTES (${payloadLength}).`);
  }

  writer.setUint16At(6, payloadLength);
  const checksum = computeChecksum(writer.rawBytes());
  writer.setUint8At(8, checksum);

  return reusableWriter ? writer.rawBytes() : writer.toUint8Array();
}

export function decodePacket(input: ArrayBuffer | Uint8Array): DecodedPacket {
  const bytes = toUint8Array(input);
  if (bytes.byteLength < HEADER_BYTE_LENGTH) {
    throw new ProtocolDecodeError(
      'HEADER_TOO_SHORT',
      `Packet length ${bytes.byteLength} is smaller than header size ${HEADER_BYTE_LENGTH}.`,
    );
  }

  const headerView = new DataView(bytes.buffer, bytes.byteOffset, HEADER_BYTE_LENGTH);
  const magic = headerView.getUint16(0, false);
  if (magic !== PROTOCOL_MAGIC) {
    throw new ProtocolDecodeError(
      'INVALID_MAGIC',
      `Invalid magic 0x${magic.toString(16)}; expected 0x${PROTOCOL_MAGIC.toString(16)}.`,
    );
  }

  const version = headerView.getUint8(2);
  if (version !== PROTOCOL_VERSION) {
    throw new ProtocolDecodeError(
      'VERSION_MISMATCH',
      `Unsupported protocol version ${version}; expected ${PROTOCOL_VERSION}.`,
    );
  }

  const msgType = headerView.getUint8(3);
  const seq = headerView.getUint16(4, false);
  const payloadLength = headerView.getUint16(6, false);
  const receivedChecksum = headerView.getUint8(8);

  if (payloadLength > MAX_PAYLOAD_BYTES) {
    throw new ProtocolDecodeError(
      'PAYLOAD_TOO_LARGE',
      `Payload length ${payloadLength} exceeds max ${MAX_PAYLOAD_BYTES}.`,
    );
  }

  const expectedTotal = HEADER_BYTE_LENGTH + payloadLength;
  if (bytes.byteLength !== expectedTotal) {
    throw new ProtocolDecodeError(
      'LENGTH_MISMATCH',
      `Expected total packet length ${expectedTotal}, got ${bytes.byteLength}.`,
    );
  }

  const computed = computeChecksum(bytes);
  if (computed !== receivedChecksum) {
    throw new ProtocolDecodeError(
      'CHECKSUM_MISMATCH',
      `Checksum mismatch: received 0x${receivedChecksum.toString(16)}, computed 0x${computed.toString(16)}.`,
    );
  }

  const payload = bytes.subarray(HEADER_BYTE_LENGTH, expectedTotal);
  const reader = new BinaryReader(payload);
  let message: ProtocolMessage;

  switch (msgType) {
    case MessageType.JOIN_ROOM:
      message = {
        type: MessageType.JOIN_ROOM,
        roomCode: reader.readString(),
        nickname: reader.readString(),
        brawlerId: reader.readUint8(),
        playerToken: reader.readString(),
      };
      break;
    case MessageType.SELECT_BRAWLER:
      message = {
        type: MessageType.SELECT_BRAWLER,
        brawlerId: reader.readUint8(),
      };
      break;
    case MessageType.START_MATCH:
      message = { type: MessageType.START_MATCH };
      break;
    case MessageType.LEAVE_ROOM:
      message = { type: MessageType.LEAVE_ROOM };
      break;
    case MessageType.PLAYER_INPUT:
      message = {
        type: MessageType.PLAYER_INPUT,
        inputSeq: reader.readUint32(),
        moveX: reader.readInt8() / 100,
        moveY: reader.readInt8() / 100,
        aimAngle: dequantizeAngle(reader.readInt16()),
        aimRangeRatio: reader.readUint8() / AIM_RANGE_SCALE,
        flags: reader.readUint8(),
      };
      break;
    case MessageType.PING:
      message = {
        type: MessageType.PING,
        clientTimeMs: reader.readUint32(),
      };
      break;
    case MessageType.SPECTATE_TARGET:
      message = {
        type: MessageType.SPECTATE_TARGET,
        targetSlot: reader.readUint8(),
      };
      break;
    case MessageType.SET_ROOM_SETTINGS: {
      const ammoReloadMode = reader.readUint8();
      if (!isAmmoReloadMode(ammoReloadMode)) {
        throw new ProtocolDecodeError(
          'INVALID_PAYLOAD',
          `Invalid ammoReloadMode in SET_ROOM_SETTINGS: ${ammoReloadMode}.`,
        );
      }
      const moveSpeedMode = reader.readUint8();
      if (!isMoveSpeedMode(moveSpeedMode)) {
        throw new ProtocolDecodeError(
          'INVALID_PAYLOAD',
          `Invalid moveSpeedMode in SET_ROOM_SETTINGS: ${moveSpeedMode}.`,
        );
      }
      message = {
        type: MessageType.SET_ROOM_SETTINGS,
        ammoReloadMode,
        moveSpeedMode,
      };
      break;
    }
    case MessageType.WELCOME: {
      const roomCode = reader.readString();
      const slot = reader.readUint8();
      const hostSlot = reader.readUint8();
      const isPrivate = reader.readUint8() === 1;
      const ammoReloadMode = reader.readUint8();
      if (!isAmmoReloadMode(ammoReloadMode)) {
        throw new ProtocolDecodeError(
          'INVALID_PAYLOAD',
          `Invalid ammoReloadMode in WELCOME: ${ammoReloadMode}.`,
        );
      }
      const moveSpeedMode = reader.readUint8();
      if (!isMoveSpeedMode(moveSpeedMode)) {
        throw new ProtocolDecodeError(
          'INVALID_PAYLOAD',
          `Invalid moveSpeedMode in WELCOME: ${moveSpeedMode}.`,
        );
      }
      const playerToken = reader.readString();
      const serverTick = reader.readUint32();
      message = {
        type: MessageType.WELCOME,
        roomCode,
        slot,
        hostSlot,
        isPrivate,
        ammoReloadMode,
        moveSpeedMode,
        playerToken,
        serverTick,
      };
      break;
    }
    case MessageType.ROOM_STATE: {
      const roomCode = reader.readString();
      const phase = reader.readUint8() as RoomPhaseValue;
      const hostSlot = reader.readUint8();
      const isPrivate = reader.readUint8() === 1;
      const ammoReloadMode = reader.readUint8();
      if (!isAmmoReloadMode(ammoReloadMode)) {
        throw new ProtocolDecodeError(
          'INVALID_PAYLOAD',
          `Invalid ammoReloadMode in ROOM_STATE: ${ammoReloadMode}.`,
        );
      }
      const moveSpeedMode = reader.readUint8();
      if (!isMoveSpeedMode(moveSpeedMode)) {
        throw new ProtocolDecodeError(
          'INVALID_PAYLOAD',
          `Invalid moveSpeedMode in ROOM_STATE: ${moveSpeedMode}.`,
        );
      }
      const countdownSec = reader.readUint8();
      const memberCount = reader.readUint8();
      const members: RoomMemberInfo[] = [];
      for (let i = 0; i < memberCount; i++) {
        const slot = reader.readUint8();
        const brawlerId = reader.readUint8();
        const flags = reader.readUint8();
        const nickname = reader.readString();
        members.push({
          slot,
          brawlerId,
          isBot: (flags & 1) !== 0,
          isHost: (flags & 2) !== 0,
          connected: (flags & 4) !== 0,
          nickname,
        });
      }
      message = {
        type: MessageType.ROOM_STATE,
        roomCode,
        phase,
        hostSlot,
        isPrivate,
        ammoReloadMode,
        moveSpeedMode,
        countdownSec,
        members,
      };
      break;
    }
    case MessageType.SNAPSHOT: {
      const serverTick = reader.readUint32();
      const lastProcessedInputSeq = reader.readUint32();
      const poisonRadius = dequantizeCoord(reader.readUint16());
      const remainingSec = reader.readUint8();
      const aliveCount = reader.readUint8();

      const brawlerCount = reader.readUint8();
      const brawlers: SnapshotBrawler[] = [];
      for (let i = 0; i < brawlerCount; i++) {
        brawlers.push({
          slot: reader.readUint8(),
          brawlerId: reader.readUint8(),
          x: dequantizeCoord(reader.readInt16()),
          y: dequantizeCoord(reader.readInt16()),
          aimAngle: dequantizeAngle(reader.readInt16()),
          hp: reader.readUint16(),
          maxHp: reader.readUint16(),
          ammo: reader.readUint8() / AMMO_SCALE,
          reloadProgress: reader.readUint8() / RELOAD_PROGRESS_SCALE,
          superCharge: reader.readUint8(),
          powerCubes: reader.readUint8(),
          flags: reader.readUint8(),
        });
      }

      const projectileCount = reader.readUint8();
      const projectiles: SnapshotProjectile[] = [];
      for (let i = 0; i < projectileCount; i++) {
        projectiles.push({
          id: reader.readUint16(),
          ownerSlot: reader.readUint8(),
          brawlerId: reader.readUint8(),
          x: dequantizeCoord(reader.readInt16()),
          y: dequantizeCoord(reader.readInt16()),
          vx: reader.readInt16(),
          vy: reader.readInt16(),
          z: reader.readUint8(),
          flags: reader.readUint8(),
        });
      }

      const crateCount = reader.readUint8();
      const crates: SnapshotCrate[] = [];
      for (let i = 0; i < crateCount; i++) {
        crates.push({
          id: reader.readUint16(),
          x: dequantizeCoord(reader.readInt16()),
          y: dequantizeCoord(reader.readInt16()),
          hp: reader.readUint16(),
          maxHp: reader.readUint16(),
        });
      }

      const cubeCount = reader.readUint8();
      const cubes: SnapshotCube[] = [];
      for (let i = 0; i < cubeCount; i++) {
        cubes.push({
          id: reader.readUint16(),
          x: dequantizeCoord(reader.readInt16()),
          y: dequantizeCoord(reader.readInt16()),
        });
      }

      message = {
        type: MessageType.SNAPSHOT,
        serverTick,
        lastProcessedInputSeq,
        poisonRadius,
        remainingSec,
        aliveCount,
        brawlers,
        projectiles,
        crates,
        cubes,
      };
      break;
    }
    case MessageType.MATCH_EVENT:
      message = {
        type: MessageType.MATCH_EVENT,
        eventType: reader.readUint8() as MatchEventTypeValue,
        sourceSlot: reader.readUint8(),
        targetSlot: reader.readUint8(),
        x: dequantizeCoord(reader.readInt16()),
        y: dequantizeCoord(reader.readInt16()),
        value: reader.readUint16(),
      };
      break;
    case MessageType.MATCH_END: {
      const rankCount = reader.readUint8();
      const rankings: MatchRankingEntry[] = [];
      for (let i = 0; i < rankCount; i++) {
        rankings.push({
          slot: reader.readUint8(),
          rank: reader.readUint8(),
          kills: reader.readUint8(),
          damageDealt: reader.readUint16(),
          powerCubes: reader.readUint8(),
          brawlerId: reader.readUint8(),
          isBot: reader.readUint8() === 1,
          nickname: reader.readString(),
        });
      }
      message = {
        type: MessageType.MATCH_END,
        rankings,
      };
      break;
    }
    case MessageType.PONG:
      message = {
        type: MessageType.PONG,
        clientTimeMs: reader.readUint32(),
        serverTimeMs: reader.readUint32(),
      };
      break;
    case MessageType.ERROR:
      message = {
        type: MessageType.ERROR,
        code: reader.readUint8() as ErrorCodeValue,
        message: reader.readString(),
      };
      break;
    default:
      throw new ProtocolDecodeError(
        'UNKNOWN_MESSAGE_TYPE',
        `Unknown message type: 0x${msgType.toString(16)}.`,
      );
  }

  reader.assertConsumed();

  return {
    version,
    msgType,
    seq,
    payloadLength,
    totalBytes: expectedTotal,
    message,
  };
}

export function inspectPacket(input: ArrayBuffer | Uint8Array): PacketInspection {
  const bytes = toUint8Array(input);
  const previewLen = Math.min(bytes.byteLength, 16);
  const hexParts: string[] = [];
  for (let i = 0; i < previewLen; i++) {
    const b = bytes[i];
    if (b !== undefined) {
      hexParts.push(b.toString(16).padStart(2, '0').toUpperCase());
    }
  }
  const hexPreview = bytes.byteLength > previewLen ? `${hexParts.join(' ')} …` : hexParts.join(' ');

  if (bytes.byteLength < HEADER_BYTE_LENGTH) {
    return {
      valid: false,
      version: 0,
      msgType: 0,
      msgName: 'TRUNCATED',
      seq: 0,
      payloadLength: 0,
      totalBytes: bytes.byteLength,
      hexPreview,
      error: 'HEADER_TOO_SHORT',
    };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, HEADER_BYTE_LENGTH);
  const version = view.getUint8(2);
  const msgType = view.getUint8(3);
  const seq = view.getUint16(4, false);
  const payloadLength = view.getUint16(6, false);

  try {
    decodePacket(bytes);
    return {
      valid: true,
      version,
      msgType,
      msgName: getMessageTypeName(msgType),
      seq,
      payloadLength,
      totalBytes: bytes.byteLength,
      hexPreview,
    };
  } catch (err) {
    return {
      valid: false,
      version,
      msgType,
      msgName: getMessageTypeName(msgType),
      seq,
      payloadLength,
      totalBytes: bytes.byteLength,
      hexPreview,
      error: err instanceof ProtocolDecodeError ? err.reason : 'DECODE_ERROR',
    };
  }
}
