import type http from 'node:http';
import { type RawData, WebSocket, WebSocketServer } from 'ws';
import {
  BinaryWriter,
  ErrorCode,
  MessageType,
  type ProtocolMessage,
  ProtocolDecodeError,
  decodePacket,
  encodePacket,
} from '@pawbrawl/protocol';
import type { ServerConfig } from './config.js';
import type { Room } from './Room.js';
import type { RoomManager } from './RoomManager.js';

interface SocketSession {
  room: Room | null;
  slot: number;
  msgWindowStart: number;
  msgCount: number;
  explicitLeave: boolean;
}

function rawDataToUint8Array(data: RawData): Uint8Array | null {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) {
    return new Uint8Array(data);
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data);
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
  }
  return null;
}

function sendPacket(ws: WebSocket, message: ProtocolMessage, seq: number): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  const writer = new BinaryWriter(128);
  ws.send(encodePacket(message, seq, writer));
}

export function attachWebSocketServer(
  httpServer: http.Server,
  config: ServerConfig,
  roomManager: RoomManager,
): WebSocketServer {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 8192 });

  wss.on('connection', (ws) => {
    const session: SocketSession = {
      room: null,
      slot: -1,
      msgWindowStart: Date.now(),
      msgCount: 0,
      explicitLeave: false,
    };

    ws.on('message', (data, isBinary) => {
      // Per-socket sliding-window rate limiter.
      const now = Date.now();
      if (now - session.msgWindowStart >= 1000) {
        session.msgWindowStart = now;
        session.msgCount = 0;
      }
      session.msgCount += 1;
      if (session.msgCount > config.rateLimitPerSec) {
        sendPacket(
          ws,
          {
            type: MessageType.ERROR,
            code: ErrorCode.RATE_LIMITED,
            message: 'Too many messages per second.',
          },
          0,
        );
        return;
      }

      if (!isBinary) {
        sendPacket(
          ws,
          {
            type: MessageType.ERROR,
            code: ErrorCode.INVALID_PACKET,
            message: 'Binary WebSocket frames required.',
          },
          0,
        );
        return;
      }

      const bytes = rawDataToUint8Array(data);
      if (!bytes) {
        sendPacket(
          ws,
          {
            type: MessageType.ERROR,
            code: ErrorCode.INVALID_PACKET,
            message: 'Unreadable binary payload.',
          },
          0,
        );
        return;
      }

      let decoded;
      try {
        decoded = decodePacket(bytes);
      } catch (err) {
        const reason = err instanceof ProtocolDecodeError ? err.reason : 'MALFORMED';
        sendPacket(
          ws,
          {
            type: MessageType.ERROR,
            code: ErrorCode.INVALID_PACKET,
            message: `Invalid packet: ${reason}`,
          },
          0,
        );
        return;
      }

      const msg = decoded.message;
      switch (msg.type) {
        case MessageType.JOIN_ROOM: {
          if (session.room) {
            session.room.leave(session.slot, true);
            session.room = null;
            session.slot = -1;
          }
          const targetRoom = roomManager.getRoom(msg.roomCode);
          if (!targetRoom) {
            sendPacket(
              ws,
              {
                type: MessageType.ERROR,
                code: ErrorCode.ROOM_NOT_FOUND,
                message: `Room ${msg.roomCode} not found.`,
              },
              decoded.seq,
            );
            return;
          }
          const result = targetRoom.join(ws, msg.nickname, msg.brawlerId, msg.playerToken);
          if (!result.ok) {
            sendPacket(
              ws,
              {
                type: MessageType.ERROR,
                code: result.code,
                message: result.message,
              },
              decoded.seq,
            );
            return;
          }
          session.room = targetRoom;
          session.slot = result.seat.slot;
          session.explicitLeave = false;
          break;
        }
        case MessageType.SELECT_BRAWLER:
          session.room?.selectBrawler(session.slot, msg.brawlerId);
          break;
        case MessageType.START_MATCH:
          session.room?.requestStartMatch(session.slot);
          break;
        case MessageType.PLAYER_INPUT:
          session.room?.handleInput(session.slot, msg);
          break;
        case MessageType.SPECTATE_TARGET:
          session.room?.setSpectateTarget(session.slot, msg.targetSlot);
          break;
        case MessageType.SET_ROOM_SETTINGS:
          session.room?.setRoomSettings(session.slot, msg.ammoReloadMode, msg.moveSpeedMode);
          break;
        case MessageType.PING:
          sendPacket(
            ws,
            {
              type: MessageType.PONG,
              clientTimeMs: msg.clientTimeMs,
              serverTimeMs: Date.now() >>> 0,
            },
            decoded.seq,
          );
          break;
        case MessageType.LEAVE_ROOM:
          session.explicitLeave = true;
          if (session.room) {
            session.room.leave(session.slot, true);
            session.room = null;
            session.slot = -1;
          }
          break;
        default:
          sendPacket(
            ws,
            {
              type: MessageType.ERROR,
              code: ErrorCode.INVALID_PACKET,
              message: 'Unsupported client message type.',
            },
            decoded.seq,
          );
          break;
      }
    });

    ws.on('close', () => {
      if (session.room && !session.explicitLeave) {
        session.room.leave(session.slot, false);
      }
      session.room = null;
      session.slot = -1;
    });
  });

  return wss;
}
