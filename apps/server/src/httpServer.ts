import type http from 'node:http';
import {
  PROTOCOL_VERSION,
  type CreateRoomResponse,
  type HealthResponse,
  type MatchmakeResponse,
} from '@pawbrawl/protocol';
import type { ServerConfig } from './config.js';
import type { RoomManager } from './RoomManager.js';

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
      const room = roomManager.findOrCreateQuickPlayRoom();
      if (!room) {
        sendJson(res, 503, { error: 'SERVER_CAPACITY_FULL' });
        return;
      }
      const payload: MatchmakeResponse = {
        roomCode: room.roomCode,
        isPrivate: false,
        wsPath: '/ws',
      };
      sendJson(res, 200, payload);
      return;
    }

    if (req.method === 'POST' && url.pathname === '/api/rooms') {
      const room = roomManager.createPrivateRoom();
      if (!room) {
        sendJson(res, 503, { error: 'SERVER_CAPACITY_FULL' });
        return;
      }
      const payload: CreateRoomResponse = {
        roomCode: room.roomCode,
        isPrivate: true,
        wsPath: '/ws',
      };
      sendJson(res, 201, payload);
      return;
    }

    sendJson(res, 404, { error: 'NOT_FOUND' });
  };
}
