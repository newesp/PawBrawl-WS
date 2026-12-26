import { RingBuffer, TypedEventBus } from '@pawbrawl/core';
import {
  BinaryWriter,
  MessageType,
  type PacketInspection,
  type ProtocolMessage,
  type ServerMessage,
  decodePacket,
  encodePacket,
  inspectPacket,
} from '@pawbrawl/protocol';

export interface LoggedPacket {
  readonly dir: 'IN' | 'OUT';
  readonly timeMs: number;
  readonly info: PacketInspection;
}

export interface NetworkMetrics {
  rttMs: number;
  bytesInPerSec: number;
  bytesOutPerSec: number;
  lastSnapshotBytes: number;
  packetsIn: number;
  packetsOut: number;
  connected: boolean;
  reconnecting: boolean;
  recentPackets: LoggedPacket[];
}

export interface SocketEvents {
  open: void;
  close: void;
  message: ServerMessage;
  status: { connected: boolean; reconnecting: boolean };
}

const SESSION_ROOM_KEY = 'pawbrawl.roomCode';
const SESSION_TOKEN_KEY = 'pawbrawl.playerToken';

/**
 * Binary WebSocket client with RTT heartbeat, exponential-backoff reconnect,
 * sessionStorage token recovery, and live packet metrics for Network Debug HUD.
 */
export class GameSocketClient {
  readonly events = new TypedEventBus<SocketEvents>();

  private readonly wsUrl: string;
  private readonly writer = new BinaryWriter(128);
  private readonly packetLog = new RingBuffer<LoggedPacket>(12);

  private ws: WebSocket | null = null;
  private seq = 1;
  private pingTimer: number | null = null;
  private metricsTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectAttempt = 0;
  private closedManually = false;

  private windowBytesIn = 0;
  private windowBytesOut = 0;

  readonly metrics: NetworkMetrics = {
    rttMs: 0,
    bytesInPerSec: 0,
    bytesOutPerSec: 0,
    lastSnapshotBytes: 0,
    packetsIn: 0,
    packetsOut: 0,
    connected: false,
    reconnecting: false,
    recentPackets: [],
  };

  constructor(wsUrl: string) {
    this.wsUrl = wsUrl;
  }

  static saveReconnectToken(roomCode: string, token: string): void {
    sessionStorage.setItem(SESSION_ROOM_KEY, roomCode);
    sessionStorage.setItem(SESSION_TOKEN_KEY, token);
  }

  static getSavedReconnectToken(roomCode: string): string {
    const savedRoom = sessionStorage.getItem(SESSION_ROOM_KEY);
    if (savedRoom && savedRoom === roomCode) {
      return sessionStorage.getItem(SESSION_TOKEN_KEY) ?? '';
    }
    return '';
  }

  static clearReconnectToken(): void {
    sessionStorage.removeItem(SESSION_ROOM_KEY);
    sessionStorage.removeItem(SESSION_TOKEN_KEY);
  }

  connect(): void {
    this.closedManually = false;
    this.openSocket();
    if (this.metricsTimer === null) {
      this.metricsTimer = window.setInterval(() => {
        this.metrics.bytesInPerSec = this.windowBytesIn;
        this.metrics.bytesOutPerSec = this.windowBytesOut;
        this.windowBytesIn = 0;
        this.windowBytesOut = 0;
        this.metrics.recentPackets = this.packetLog.toArray().reverse();
      }, 1000);
    }
  }

  send(message: ProtocolMessage): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const seq = this.seq;
    this.seq = (this.seq + 1) & 0xffff;
    const bytes = encodePacket(message, seq, this.writer);
    const copy = bytes.slice();
    this.ws.send(copy);

    this.windowBytesOut += copy.byteLength;
    this.metrics.packetsOut += 1;
    this.packetLog.push({ dir: 'OUT', timeMs: Date.now(), info: inspectPacket(copy) });
  }

  disconnect(): void {
    this.closedManually = true;
    this.clearTimers();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.metrics.connected = false;
    this.metrics.reconnecting = false;
    this.events.emit('status', { connected: false, reconnecting: false });
  }

  private openSocket(): void {
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
    }

    const ws = new WebSocket(this.wsUrl);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempt = 0;
      this.metrics.connected = true;
      this.metrics.reconnecting = false;
      this.events.emit('status', { connected: true, reconnecting: false });
      this.events.emit('open', undefined);
      this.startPingLoop();
    };

    ws.onmessage = (event) => {
      if (!(event.data instanceof ArrayBuffer)) return;
      const bytes = new Uint8Array(event.data);
      this.windowBytesIn += bytes.byteLength;
      this.metrics.packetsIn += 1;

      const info = inspectPacket(bytes);
      // Throttle snapshot logging slightly to keep debug log readable while recording real bytes.
      if (info.msgType !== MessageType.SNAPSHOT || this.metrics.packetsIn % 4 === 0) {
        this.packetLog.push({ dir: 'IN', timeMs: Date.now(), info });
      }

      if (!info.valid) return;
      const decoded = decodePacket(bytes);
      const msg = decoded.message as ServerMessage;

      if (msg.type === MessageType.SNAPSHOT) {
        this.metrics.lastSnapshotBytes = bytes.byteLength;
      } else if (msg.type === MessageType.PONG) {
        const rtt = (Date.now() >>> 0) - msg.clientTimeMs;
        if (rtt >= 0 && rtt < 10_000) {
          this.metrics.rttMs = rtt;
        }
      } else if (msg.type === MessageType.WELCOME) {
        GameSocketClient.saveReconnectToken(msg.roomCode, msg.playerToken);
      }

      this.events.emit('message', msg);
    };

    ws.onclose = () => {
      this.stopPingLoop();
      this.metrics.connected = false;
      this.events.emit('close', undefined);

      if (!this.closedManually && this.reconnectAttempt < 5) {
        this.metrics.reconnecting = true;
        this.events.emit('status', { connected: false, reconnecting: true });
        const delayMs = Math.min(8000, 600 * 2 ** this.reconnectAttempt);
        this.reconnectAttempt += 1;
        this.reconnectTimer = window.setTimeout(() => {
          this.openSocket();
        }, delayMs);
      } else {
        this.metrics.reconnecting = false;
        this.events.emit('status', { connected: false, reconnecting: false });
      }
    };

    ws.onerror = () => {
      // onclose handles retry state transitions cleanly.
    };
  }

  private startPingLoop(): void {
    this.stopPingLoop();
    this.send({ type: MessageType.PING, clientTimeMs: Date.now() >>> 0 });
    this.pingTimer = window.setInterval(() => {
      this.send({ type: MessageType.PING, clientTimeMs: Date.now() >>> 0 });
    }, 2000);
  }

  private stopPingLoop(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearTimers(): void {
    this.stopPingLoop();
    if (this.metricsTimer !== null) {
      window.clearInterval(this.metricsTimer);
      this.metricsTimer = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
