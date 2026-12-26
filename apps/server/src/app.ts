import http from 'node:http';
import type { WebSocketServer } from 'ws';
import { type ServerConfig, loadServerConfig } from './config.js';
import { createHttpHandler } from './httpServer.js';
import { RoomManager } from './RoomManager.js';
import { attachWebSocketServer } from './wsServer.js';

export interface ServerApp {
  readonly config: ServerConfig;
  readonly httpServer: http.Server;
  readonly wss: WebSocketServer;
  readonly roomManager: RoomManager;
  listen(): Promise<{ port: number; url: string; wsUrl: string }>;
  close(): Promise<void>;
}

export function createServerApp(overrides: Partial<ServerConfig> = {}): ServerApp {
  const config = loadServerConfig(overrides);
  const startedAtMs = Date.now();
  const roomManager = new RoomManager(config);
  const httpServer = http.createServer(createHttpHandler(config, roomManager, startedAtMs));
  const wss = attachWebSocketServer(httpServer, config, roomManager);

  return {
    config,
    httpServer,
    wss,
    roomManager,
    listen(): Promise<{ port: number; url: string; wsUrl: string }> {
      return new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(config.port, config.host, () => {
          httpServer.off('error', reject);
          const addr = httpServer.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : config.port;
          const url = `http://127.0.0.1:${actualPort}`;
          const wsUrl = `ws://127.0.0.1:${actualPort}/ws`;
          resolve({ port: actualPort, url, wsUrl });
        });
      });
    },
    close(): Promise<void> {
      return new Promise((resolve) => {
        roomManager.disposeAll();
        for (const client of wss.clients) {
          client.terminate();
        }
        wss.close(() => {
          httpServer.close(() => {
            resolve();
          });
        });
      });
    },
  };
}
