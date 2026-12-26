import type http from 'node:http';
import {
  AmmoReloadMode,
  type AmmoReloadModeValue,
  DEFAULT_MOVE_SPEED_MODE,
  type MoveSpeedModeValue,
  PROTOCOL_VERSION,
  type CreateRoomResponse,
  type HealthResponse,
  type MatchmakeResponse,
  isAmmoReloadMode,
  isMoveSpeedMode,
} from '@pawbrawl/protocol';
import type { ServerConfig } from './config.js';
import type { RoomManager } from './RoomManager.js';

const MAX_JSON_BODY_BYTES = 2048;

function readOptionalJsonBody(req: http.IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let exceeded = false;
    req.on('data', (chunk: Buffer | string) => {
      if (exceeded) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      totalBytes += buf.byteLength;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        exceeded = true;
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (exceeded || chunks.length === 0) {
        resolve(null);
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw.length === 0) {
        resolve(null);
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => {
      resolve(null);
    });
  });
}

function applyCors(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  allowedOrigins: readonly string[],
): void {
  const origin = req.headers.origin;
  if (allowedOrigins.includes('*')) {
    res.setHeader('Access-Control-Allow-Origin', origin ?? '*');
  } else if (origin && allowedOrigins.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function parseRoomSettingsBody(body: unknown): {
  ammoReloadMode: AmmoReloadModeValue;
  moveSpeedMode: MoveSpeedModeValue;
} {
  let ammoReloadMode: AmmoReloadModeValue = AmmoReloadMode.PER_SLOT;
  let moveSpeedMode: MoveSpeedModeValue = DEFAULT_MOVE_SPEED_MODE;
  if (typeof body === 'object' && body !== null) {
    if ('ammoReloadMode' in body && isAmmoReloadMode(body.ammoReloadMode)) {
      ammoReloadMode = body.ammoReloadMode;
    }
    if ('moveSpeedMode' in body && isMoveSpeedMode(body.moveSpeedMode)) {
      moveSpeedMode = body.moveSpeedMode;
    }
  }
  return { ammoReloadMode, moveSpeedMode };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

export function createHttpHandler(
  config: ServerConfig,
  roomManager: RoomManager,
  startedAtMs: number,
): http.RequestListener {
  return (req, res) => {
    applyCors(req, res, config.allowedOrigins);
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');

    if (req.method === 'GET' && url.pathname === '/health') {
      const payload: HealthResponse = {
        status: 'ok',
        uptimeSec: Math.round((Date.now() - startedAtMs) / 1000),
        activeRooms: roomManager.activeRoomCount,
        connectedPlayers: roomManager.connectedPlayerCount,
        protocolVersion: PROTOCOL_VERSION,
        timestamp: Date.now(),
      };
      sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/rooms') {
      sendJson(res, 200, { rooms: roomManager.listSummaries() });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/matchmake') {
      void readOptionalJsonBody(req).then((body) => {
        if (res.writableEnded) return;
        const { ammoReloadMode, moveSpeedMode } = parseRoomSettingsBody(body);
        const room = roomManager.findOrCreateQuickPlayRoom(ammoReloadMode, moveSpeedMode);
        if (!room) {
          sendJson(res, 503, { error: 'SERVER_CAPACITY_FULL' });
          return;
        }
        const payload: MatchmakeResponse = {
          roomCode: room.roomCode,
          isPrivate: false,
          wsPath: '/ws',
          ammoReloadMode: room.currentAmmoReloadMode,
          moveSpeedMode: room.currentMoveSpeedMode,
        };
        sendJson(res, 200, payload);
      });
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      void readOptionalJsonBody(req).then((body) => {
        if (res.writableEnded) return;
        const { ammoReloadMode, moveSpeedMode } = parseRoomSettingsBody(body);
        const room = roomManager.createPrivateRoom(ammoReloadMode, moveSpeedMode);
        if (!room) {
          sendJson(res, 503, { error: 'SERVER_CAPACITY_FULL' });
          return;
        }
        const payload: CreateRoomResponse = {
          roomCode: room.roomCode,
          isPrivate: true,
          wsPath: '/ws',
          ammoReloadMode: room.currentAmmoReloadMode,
          moveSpeedMode: room.currentMoveSpeedMode,
        };
        sendJson(res, 201, payload);
      });
      return;
    }

    sendJson(res, 404, { error: 'NOT_FOUND' });
  };
}
