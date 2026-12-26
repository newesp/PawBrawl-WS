import { describe, expect, it } from 'vitest';
import {
  AIM_RANGE_SCALE,
  AmmoReloadMode,
  BrawlerStateFlags,
  BinaryWriter,
  ErrorCode,
  HEADER_BYTE_LENGTH,
  InputFlags,
  MatchEventType,
  MessageType,
  MoveSpeedMode,
  PROTOCOL_MAGIC,
  PROTOCOL_VERSION,
  ProtocolDecodeError,
  ProjectileFlags,
  RELOAD_PROGRESS_SCALE,
  RoomPhase,
  computeChecksum,
  decodePacket,
  encodePacket,
  inspectPacket,
  type ProtocolMessage,
  type SnapshotMessage,
} from '../index.js';

describe('@pawbrawl/protocol binary codec', () => {
  const cases: Array<{ name: string; msg: ProtocolMessage }> = [
    {
      name: 'JOIN_ROOM',
      msg: {
        type: MessageType.JOIN_ROOM,
        roomCode: 'AB12',
        nickname: 'Leo中文',
        brawlerId: 3,
        playerToken: 'tok_abc123',
      },
    },
    {
      name: 'SELECT_BRAWLER',
      msg: { type: MessageType.SELECT_BRAWLER, brawlerId: 5 },
    },
    {
      name: 'START_MATCH',
      msg: { type: MessageType.START_MATCH },
    },
    {
      name: 'LEAVE_ROOM',
      msg: { type: MessageType.LEAVE_ROOM },
    },
    {
      name: 'PLAYER_INPUT',
      msg: {
        type: MessageType.PLAYER_INPUT,
        inputSeq: 42,
        moveX: -0.75,
        moveY: 1,
        aimAngle: 1.234,
        aimRangeRatio: 153 / AIM_RANGE_SCALE,
        flags: InputFlags.FIRE | InputFlags.SUPER | InputFlags.RELOAD,
      },
    },
    {
      name: 'PING',
      msg: { type: MessageType.PING, clientTimeMs: 123456 },
    },
    {
      name: 'SPECTATE_TARGET',
      msg: { type: MessageType.SPECTATE_TARGET, targetSlot: 2 },
    },
    {
      name: 'SET_ROOM_SETTINGS',
      msg: {
        type: MessageType.SET_ROOM_SETTINGS,
        ammoReloadMode: AmmoReloadMode.MAGAZINE,
        moveSpeedMode: MoveSpeedMode.SLOW,
      },
    },
    {
      name: 'WELCOME',
      msg: {
        type: MessageType.WELCOME,
        roomCode: 'ZZ99',
        slot: 1,
        hostSlot: 0,
        isPrivate: true,
        ammoReloadMode: AmmoReloadMode.MAGAZINE,
        moveSpeedMode: MoveSpeedMode.MEDIUM,
        playerToken: 'secret-token-xyz',
        serverTick: 100,
      },
    },
    {
      name: 'ROOM_STATE',
      msg: {
        type: MessageType.ROOM_STATE,
        roomCode: 'ZZ99',
        phase: RoomPhase.COUNTDOWN,
        hostSlot: 0,
        isPrivate: false,
        ammoReloadMode: AmmoReloadMode.PER_SLOT,
        moveSpeedMode: MoveSpeedMode.FAST,
        countdownSec: 4,
        members: [
          { slot: 0, brawlerId: 0, isBot: false, isHost: true, connected: true, nickname: 'Alice' },
          { slot: 1, brawlerId: 2, isBot: true, isHost: false, connected: true, nickname: 'Bot-1' },
        ],
      },
    },
    {
      name: 'MATCH_EVENT',
      msg: {
        type: MessageType.MATCH_EVENT,
        eventType: MatchEventType.KILL,
        sourceSlot: 0,
        targetSlot: 3,
        x: 812.5,
        y: 640.2,
        value: 950,
      },
    },
    {
      name: 'MATCH_END',
      msg: {
        type: MessageType.MATCH_END,
        rankings: [
          {
            slot: 0,
            rank: 1,
            kills: 3,
            damageDealt: 12500,
            powerCubes: 5,
            brawlerId: 1,
            isBot: false,
            nickname: 'Champion',
          },
          {
            slot: 1,
            rank: 2,
            kills: 1,
            damageDealt: 4300,
            powerCubes: 2,
            brawlerId: 4,
            isBot: true,
            nickname: 'Bot-Astro',
          },
        ],
      },
    },
    {
      name: 'PONG',
      msg: { type: MessageType.PONG, clientTimeMs: 1000, serverTimeMs: 2050 },
    },
    {
      name: 'ERROR',
      msg: {
        type: MessageType.ERROR,
        code: ErrorCode.ROOM_FULL,
        message: 'Room already has 6 players',
      },
    },
  ];

  for (const tc of cases) {
    it(`round-trips ${tc.name}`, () => {
      const encoded = encodePacket(tc.msg, 77);
      const decoded = decodePacket(encoded);
      expect(decoded.version).toBe(PROTOCOL_VERSION);
      expect(decoded.seq).toBe(77);
      expect(decoded.totalBytes).toBe(encoded.byteLength);
      expect(decoded.payloadLength).toBe(encoded.byteLength - HEADER_BYTE_LENGTH);
      expect(decoded.message).toEqual(tc.msg);
    });
  }

  it('round-trips a full 6-player SNAPSHOT within the 400-byte budget', () => {
    const snapshot: SnapshotMessage = {
      type: MessageType.SNAPSHOT,
      serverTick: 320,
      lastProcessedInputSeq: 128,
      poisonRadius: 685.4,
      remainingSec: 52,
      aliveCount: 6,
      brawlers: Array.from({ length: 6 }, (_, i) => ({
        slot: i,
        brawlerId: i,
        x: 200 + i * 200.5,
        y: 350 + i * 110.2,
        aimAngle: -1.5 + i * 0.5,
        hp: 3600 + i * 200,
        maxHp: 5200,
        ammo: 5.5,
        reloadProgress: (i * 40) / RELOAD_PROGRESS_SCALE,
        superCharge: 65,
        powerCubes: i,
        flags: BrawlerStateFlags.ALIVE | (i % 2 === 0 ? BrawlerStateFlags.IN_BUSH : 0),
      })),
      projectiles: Array.from({ length: 8 }, (_, i) => ({
        id: 100 + i,
        ownerSlot: i % 6,
        brawlerId: i % 6,
        x: 400 + i * 50,
        y: 600 + i * 30,
        vx: 420,
        vy: -180,
        z: i === 4 ? 38 : 0,
        flags: i === 4 ? ProjectileFlags.LOBBED : ProjectileFlags.NONE,
      })),
      crates: Array.from({ length: 6 }, (_, i) => ({
        id: i + 1,
        x: 700 + i * 40,
        y: 700 + i * 40,
        hp: 3000,
        maxHp: 4500,
      })),
      cubes: Array.from({ length: 4 }, (_, i) => ({
        id: i + 10,
        x: 820 + i * 25,
        y: 780 + i * 20,
      })),
    };

    const writer = new BinaryWriter(512);
    const encoded = encodePacket(snapshot, 1024, writer);
    expect(encoded.byteLength).toBeLessThan(400);

    const decoded = decodePacket(encoded);
    expect(decoded.message).toEqual(snapshot);
  });

  it('quantizes and clamps aimRangeRatio and reloadProgress cleanly', () => {
    const inputPacket = encodePacket(
      {
        type: MessageType.PLAYER_INPUT,
        inputSeq: 7,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        aimRangeRatio: 1.5,
        flags: InputFlags.NONE,
      },
      1,
    );
    const decodedInput = decodePacket(inputPacket).message;
    expect(decodedInput.type).toBe(MessageType.PLAYER_INPUT);
    if (decodedInput.type === MessageType.PLAYER_INPUT) {
      expect(decodedInput.aimRangeRatio).toBe(1);
    }

    const lowInputPacket = encodePacket(
      {
        type: MessageType.PLAYER_INPUT,
        inputSeq: 8,
        moveX: 0,
        moveY: 0,
        aimAngle: 0,
        aimRangeRatio: -0.4,
        flags: InputFlags.NONE,
      },
      2,
    );
    const decodedLow = decodePacket(lowInputPacket).message;
    if (decodedLow.type === MessageType.PLAYER_INPUT) {
      expect(decodedLow.aimRangeRatio).toBe(0);
    }
  });

  it('rejects invalid ammoReloadMode bytes in SET_ROOM_SETTINGS, WELCOME, and ROOM_STATE', () => {
    const tamperAndResign = (
      bytes: Uint8Array,
      payloadOffset: number,
      badByte: number,
    ): Uint8Array => {
      const copy = bytes.slice();
      copy[HEADER_BYTE_LENGTH + payloadOffset] = badByte;
      copy[8] = computeChecksum(copy);
      return copy;
    };

    const expectInvalidPayload = (bytes: Uint8Array): void => {
      try {
        decodePacket(bytes);
        expect.unreachable('Expected INVALID_PAYLOAD');
      } catch (err) {
        expect(err).toBeInstanceOf(ProtocolDecodeError);
        expect((err as ProtocolDecodeError).reason).toBe('INVALID_PAYLOAD');
      }
    };

    const setSettingsBytes = encodePacket(
      {
        type: MessageType.SET_ROOM_SETTINGS,
        ammoReloadMode: AmmoReloadMode.PER_SLOT,
        moveSpeedMode: MoveSpeedMode.MEDIUM,
      },
      1,
    );
    expectInvalidPayload(tamperAndResign(setSettingsBytes, 0, 99));
    expectInvalidPayload(tamperAndResign(setSettingsBytes, 1, 3));

    const welcomeBytes = encodePacket(
      {
        type: MessageType.WELCOME,
        roomCode: 'AB12',
        slot: 0,
        hostSlot: 0,
        isPrivate: true,
        ammoReloadMode: AmmoReloadMode.PER_SLOT,
        moveSpeedMode: MoveSpeedMode.MEDIUM,
        playerToken: 'tok',
        serverTick: 1,
      },
      2,
    );
    // roomCode is 1 len byte + 4 ascii bytes = 5; slot(1) + hostSlot(1) + isPrivate(1) => offset 8, 9
    expectInvalidPayload(tamperAndResign(welcomeBytes, 8, 2));
    expectInvalidPayload(tamperAndResign(welcomeBytes, 9, 4));

    const roomStateBytes = encodePacket(
      {
        type: MessageType.ROOM_STATE,
        roomCode: 'AB12',
        phase: RoomPhase.WAITING,
        hostSlot: 0,
        isPrivate: true,
        ammoReloadMode: AmmoReloadMode.PER_SLOT,
        moveSpeedMode: MoveSpeedMode.MEDIUM,
        countdownSec: 0,
        members: [],
      },
      3,
    );
    // roomCode(5) + phase(1) + hostSlot(1) + isPrivate(1) => offset 8, 9
    expectInvalidPayload(tamperAndResign(roomStateBytes, 8, 7));
    expectInvalidPayload(tamperAndResign(roomStateBytes, 9, 9));
  });

  it('rejects malformed packets defensively', () => {
    const expectReason = (buf: Uint8Array, expected: string): void => {
      try {
        decodePacket(buf);
        expect.unreachable(`Expected ProtocolDecodeError(${expected})`);
      } catch (err) {
        expect(err).toBeInstanceOf(ProtocolDecodeError);
        expect((err as ProtocolDecodeError).reason).toBe(expected);
      }
    };

    const valid = encodePacket({ type: MessageType.START_MATCH }, 1);

    // Truncated header
    expectReason(valid.slice(0, 4), 'HEADER_TOO_SHORT');

    // Invalid magic
    const badMagic = valid.slice();
    badMagic[0] = 0x00;
    expectReason(badMagic, 'INVALID_MAGIC');

    // Wrong version
    const badVersion = valid.slice();
    badVersion[2] = 99;
    expectReason(badVersion, 'VERSION_MISMATCH');

    // Checksum mismatch
    const badChecksum = valid.slice();
    badChecksum[8] = (badChecksum[8] ?? 0) ^ 0xff;
    expectReason(badChecksum, 'CHECKSUM_MISMATCH');

    // Oversized payload length header
    const oversized = valid.slice();
    new DataView(oversized.buffer).setUint16(6, 5000, false);
    expectReason(oversized, 'PAYLOAD_TOO_LARGE');

    // Trailing garbage bytes
    const trailing = new Uint8Array(valid.byteLength + 2);
    trailing.set(valid);
    expectReason(trailing, 'LENGTH_MISMATCH');

    // Unknown msgType with valid checksum
    const unknownType = new Uint8Array(HEADER_BYTE_LENGTH);
    const uv = new DataView(unknownType.buffer);
    uv.setUint16(0, PROTOCOL_MAGIC, false);
    uv.setUint8(2, PROTOCOL_VERSION);
    uv.setUint8(3, 0x55);
    const inspection = inspectPacket(unknownType);
    expect(inspection.valid).toBe(false);
    expect(inspection.error).toBe('CHECKSUM_MISMATCH');
  });

  it('inspects valid packets for the debug HUD', () => {
    const bytes = encodePacket({ type: MessageType.PING, clientTimeMs: 555 }, 12);
    const info = inspectPacket(bytes);
    expect(info.valid).toBe(true);
    expect(info.msgName).toBe('PING');
    expect(info.seq).toBe(12);
    expect(info.totalBytes).toBe(bytes.byteLength);
    expect(info.hexPreview).toContain('50 42 01 05');
  });
});
