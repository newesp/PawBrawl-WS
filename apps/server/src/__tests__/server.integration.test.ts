import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import {
  AmmoReloadMode,
  ErrorCode,
  InputFlags,
  MAX_AMMO,
  MessageType,
  MoveSpeedMode,
  PROTOCOL_VERSION,
  RoomPhase,
  type CreateRoomResponse,
  type DecodedPacket,
  type HealthResponse,
  type MatchmakeResponse,
  type ProtocolMessage,
  type RoomStateMessage,
  type SnapshotMessage,
  type WelcomeMessage,
  decodePacket,
  encodePacket,
} from '@pawbrawl/protocol';
import { type ServerApp, createServerApp } from '../app.js';

class TestClient {
  readonly ws: WebSocket;
  private readonly queue: DecodedPacket[] = [];
  private readonly waiters: Array<(pkt: DecodedPacket) => void> = [];
  private seq = 1;

  constructor(ws: WebSocket) {
    this.ws = ws;
    ws.on('message', (data) => {
      const bytes =
        data instanceof Buffer
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data as ArrayBuffer);
      const pkt = decodePacket(bytes);
      const waiter = this.waiters.shift();
      if (waiter) {
        waiter(pkt);
      } else {
        this.queue.push(pkt);
      }
    });
  }

  static connect(wsUrl: string): Promise<TestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      ws.once('open', () => resolve(new TestClient(ws)));
      ws.once('error', reject);
    });
  }

  send(msg: ProtocolMessage): void {
    this.ws.send(encodePacket(msg, this.seq++));
  }

  async nextOfType<T extends ProtocolMessage['type']>(
    type: T,
    timeoutMs = 3000,
  ): Promise<Extract<ProtocolMessage, { type: T }>> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      const idx = this.queue.findIndex((p) => p.message.type === type);
      if (idx !== -1) {
        const pkt = this.queue.splice(idx, 1)[0]!;
        return pkt.message as Extract<ProtocolMessage, { type: T }>;
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => {
            reject(new Error(`Timed out waiting for message type 0x${type.toString(16)}`));
          },
          Math.max(50, timeoutMs - (Date.now() - start)),
        );
        this.waiters.push((pkt) => {
          clearTimeout(timer);
          if (pkt.message.type === type) {
            this.queue.unshift(pkt);
          } else {
            this.queue.push(pkt);
          }
          resolve();
        });
      });
    }
    throw new Error(`Timed out waiting for message type 0x${type.toString(16)}`);
  }

  close(): Promise<void> {
    return new Promise((resolve) => {
      if (this.ws.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      this.ws.once('close', () => resolve());
      this.ws.close();
    });
  }
}

describe('@pawbrawl/server integration', () => {
  let app: ServerApp | null = null;
  let clients: TestClient[] = [];

  afterEach(async () => {
    for (const c of clients) {
      await c.close();
    }
    clients = [];
    if (app) {
      await app.close();
      app = null;
    }
  });

  async function boot(overrides = {}): Promise<{ url: string; wsUrl: string; app: ServerApp }> {
    app = createServerApp({ port: 0, ...overrides });
    const info = await app.listen();
    return { url: info.url, wsUrl: info.wsUrl, app };
  }

  it('serves /health and HTTP room creation/matchmaking endpoints', async () => {
    const { url } = await boot();
    const healthRes = await fetch(`${url}/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as HealthResponse;
    expect(health.status).toBe('ok');
    expect(health.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(health.activeRooms).toBe(0);

    const createRes = await fetch(`${url}/api/rooms`, { method: 'POST' });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { roomCode: string; isPrivate: boolean };
    expect(created.roomCode).toMatch(/^[A-Z0-9]{4}$/);
    expect(created.isPrivate).toBe(true);

    const mmRes = await fetch(`${url}/api/matchmake`, { method: 'POST' });
    expect(mmRes.status).toBe(200);
    const mm = (await mmRes.json()) as { roomCode: string; isPrivate: boolean };
    expect(mm.isPrivate).toBe(false);
    expect(mm.roomCode).not.toBe(created.roomCode);
  });

  it('transfers Host to earliest remaining player when Private Room Host leaves', async () => {
    const { url, wsUrl, app: srv } = await boot();
    const { roomCode } = (await (await fetch(`${url}/api/rooms`, { method: 'POST' })).json()) as {
      roomCode: string;
    };

    const c1 = await TestClient.connect(wsUrl);
    const c2 = await TestClient.connect(wsUrl);
    clients.push(c1, c2);

    c1.send({
      type: MessageType.JOIN_ROOM,
      roomCode,
      nickname: 'HostOne',
      brawlerId: 0,
      playerToken: '',
    });
    const w1 = await c1.nextOfType(MessageType.WELCOME);
    expect(w1.hostSlot).toBe(w1.slot);

    c2.send({
      type: MessageType.JOIN_ROOM,
      roomCode,
      nickname: 'GuestTwo',
      brawlerId: 2,
      playerToken: '',
    });
    const w2 = await c2.nextOfType(MessageType.WELCOME);
    expect(w2.hostSlot).toBe(w1.slot);

    // Non-host trying to start match gets NOT_HOST error.
    c2.send({ type: MessageType.START_MATCH });
    const err = await c2.nextOfType(MessageType.ERROR);
    expect(err.code).toBe(ErrorCode.NOT_HOST);

    // Host leaves explicitly -> Host transfers to c2.
    c1.send({ type: MessageType.LEAVE_ROOM });
    const transferred = await new Promise<RoomStateMessage>((resolve) => {
      const check = async (): Promise<void> => {
        const rs = await c2.nextOfType(MessageType.ROOM_STATE);
        if (rs.hostSlot === w2.slot && rs.members.length === 1) {
          resolve(rs);
          return;
        }
        await check();
      };
      void check();
    });
    expect(transferred.hostSlot).toBe(w2.slot);

    // Last player leaves -> room disposed (zero leaks).
    c2.send({ type: MessageType.LEAVE_ROOM });
    await new Promise((r) => setTimeout(r, 80));
    expect(srv.roomManager.activeRoomCount).toBe(0);
  });

  it('rejects invalid room code, invalid packet, and match-in-progress join', async () => {
    const { url, wsUrl } = await boot();
    const c1 = await TestClient.connect(wsUrl);
    clients.push(c1);

    // Malformed binary bytes -> INVALID_PACKET
    c1.ws.send(Uint8Array.from([1, 2, 3]));
    const invalidErr = await c1.nextOfType(MessageType.ERROR);
    expect(invalidErr.code).toBe(ErrorCode.INVALID_PACKET);

    // Unknown room code -> ROOM_NOT_FOUND
    c1.send({
      type: MessageType.JOIN_ROOM,
      roomCode: 'NOPE',
      nickname: 'Lost',
      brawlerId: 0,
      playerToken: '',
    });
    const notFoundErr = await c1.nextOfType(MessageType.ERROR);
    expect(notFoundErr.code).toBe(ErrorCode.ROOM_NOT_FOUND);

    // Start private match and verify outsider gets MATCH_IN_PROGRESS
    const { roomCode } = (await (await fetch(`${url}/api/rooms`, { method: 'POST' })).json()) as {
      roomCode: string;
    };
    c1.send({
      type: MessageType.JOIN_ROOM,
      roomCode,
      nickname: 'Host',
      brawlerId: 1,
      playerToken: '',
    });
    await c1.nextOfType(MessageType.WELCOME);
    c1.send({ type: MessageType.START_MATCH });
    // Receive snapshot confirming PLAYING phase
    await c1.nextOfType(MessageType.SNAPSHOT);

    const outsider = await TestClient.connect(wsUrl);
    clients.push(outsider);
    outsider.send({
      type: MessageType.JOIN_ROOM,
      roomCode,
      nickname: 'Late',
      brawlerId: 0,
      playerToken: '',
    });
    const inProgErr = await outsider.nextOfType(MessageType.ERROR);
    expect(inProgErr.code).toBe(ErrorCode.MATCH_IN_PROGRESS);
  });

  it('streams binary snapshots, advances lastProcessedInputSeq, and supports token reconnect', async () => {
    const { url, wsUrl, app: srv } = await boot({ reconnectGraceMs: 5000 });
    const { roomCode } = (await (await fetch(`${url}/api/rooms`, { method: 'POST' })).json()) as {
      roomCode: string;
    };

    const c1 = await TestClient.connect(wsUrl);
    clients.push(c1);
    c1.send({
      type: MessageType.JOIN_ROOM,
      roomCode,
      nickname: 'Reconnector',
      brawlerId: 3,
      playerToken: '',
    });
    const welcome: WelcomeMessage = await c1.nextOfType(MessageType.WELCOME);
    c1.send({ type: MessageType.START_MATCH });

    // Send input and wait for snapshot acknowledging inputSeq 7.
    c1.send({
      type: MessageType.PLAYER_INPUT,
      inputSeq: 7,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 1,
      flags: InputFlags.FIRE,
    });

    const snap = await new Promise<SnapshotMessage>((resolve) => {
      const poll = async (): Promise<void> => {
        const s = await c1.nextOfType(MessageType.SNAPSHOT);
        if (s.lastProcessedInputSeq >= 7) {
          resolve(s);
          return;
        }
        await poll();
      };
      void poll();
    });
    expect(snap.lastProcessedInputSeq).toBe(7);
    expect(snap.aliveCount).toBe(6);

    // Unexpected disconnect (no LEAVE_ROOM) -> room stays alive during grace window.
    await c1.close();
    await new Promise((r) => setTimeout(r, 80));
    expect(srv.roomManager.activeRoomCount).toBe(1);

    // Reconnect using saved playerToken -> reclaims same slot!
    const c1Back = await TestClient.connect(wsUrl);
    clients.push(c1Back);
    c1Back.send({
      type: MessageType.JOIN_ROOM,
      roomCode,
      nickname: 'Reconnector',
      brawlerId: 3,
      playerToken: welcome.playerToken,
    });
    const welcomeBack = await c1Back.nextOfType(MessageType.WELCOME);
    expect(welcomeBack.slot).toBe(welcome.slot);

    const state = await c1Back.nextOfType(MessageType.ROOM_STATE);
    expect(state.phase).toBe(RoomPhase.PLAYING);

    // Explicit leave cleans up room immediately.
    c1Back.send({ type: MessageType.LEAVE_ROOM });
    await new Promise((r) => setTimeout(r, 80));
    expect(srv.roomManager.activeRoomCount).toBe(0);
  });

  it('queues same-tick tap and release inputs so movement and shots are not overwritten', async () => {
    const { url, wsUrl } = await boot();
    const { roomCode } = (await (await fetch(`${url}/api/rooms`, { method: 'POST' })).json()) as {
      roomCode: string;
    };

    const c1 = await TestClient.connect(wsUrl);
    clients.push(c1);
    c1.send({
      type: MessageType.JOIN_ROOM,
      roomCode,
      nickname: 'Tapper',
      brawlerId: 0,
      playerToken: '',
    });
    const welcome = await c1.nextOfType(MessageType.WELCOME);
    c1.send({ type: MessageType.START_MATCH });

    const initialSnap = await c1.nextOfType(MessageType.SNAPSHOT);
    const startSelf = initialSnap.brawlers.find((b) => b.slot === welcome.slot)!;

    // Send a short move + fire tap followed immediately by a release inside the same 50ms tick.
    c1.send({
      type: MessageType.PLAYER_INPUT,
      inputSeq: 1,
      moveX: 1,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 1,
      flags: InputFlags.FIRE,
    });
    c1.send({
      type: MessageType.PLAYER_INPUT,
      inputSeq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 1,
      flags: 0,
    });

    const ackedSeqs: number[] = [];
    let finalSnap: SnapshotMessage | null = null;
    while (!finalSnap) {
      const s = await c1.nextOfType(MessageType.SNAPSHOT);
      if (s.lastProcessedInputSeq > 0) {
        ackedSeqs.push(s.lastProcessedInputSeq);
      }
      if (s.lastProcessedInputSeq >= 2) {
        finalSnap = s;
      }
    }

    const endSelf = finalSnap.brawlers.find((b) => b.slot === welcome.slot)!;
    // Input #1 must have been simulated on its own tick before #2 stopped movement.
    expect(ackedSeqs).toContain(1);
    expect(ackedSeqs).toContain(2);
    expect(endSelf.x).toBeGreaterThan(startSelf.x + 5);
    expect(endSelf.ammo).toBeLessThan(MAX_AMMO);
  });

  it('supports private room ammoReloadMode and moveSpeedMode creation, host live toggle, and match simulation', async () => {
    const { url, wsUrl } = await boot();
    const createRes = await fetch(`${url}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ammoReloadMode: AmmoReloadMode.MAGAZINE,
        moveSpeedMode: MoveSpeedMode.SLOW,
      }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as CreateRoomResponse;
    expect(created.ammoReloadMode).toBe(AmmoReloadMode.MAGAZINE);
    expect(created.moveSpeedMode).toBe(MoveSpeedMode.SLOW);

    const host = await TestClient.connect(wsUrl);
    const guest = await TestClient.connect(wsUrl);
    clients.push(host, guest);

    host.send({
      type: MessageType.JOIN_ROOM,
      roomCode: created.roomCode,
      nickname: 'HostMag',
      brawlerId: 0,
      playerToken: '',
    });
    const hostWelcome = await host.nextOfType(MessageType.WELCOME);
    expect(hostWelcome.ammoReloadMode).toBe(AmmoReloadMode.MAGAZINE);
    expect(hostWelcome.moveSpeedMode).toBe(MoveSpeedMode.SLOW);
    const initialState = await host.nextOfType(MessageType.ROOM_STATE);
    expect(initialState.ammoReloadMode).toBe(AmmoReloadMode.MAGAZINE);
    expect(initialState.moveSpeedMode).toBe(MoveSpeedMode.SLOW);

    guest.send({
      type: MessageType.JOIN_ROOM,
      roomCode: created.roomCode,
      nickname: 'GuestMag',
      brawlerId: 4,
      playerToken: '',
    });
    const guestWelcome = await guest.nextOfType(MessageType.WELCOME);
    expect(guestWelcome.ammoReloadMode).toBe(AmmoReloadMode.MAGAZINE);
    expect(guestWelcome.moveSpeedMode).toBe(MoveSpeedMode.SLOW);
    await guest.nextOfType(MessageType.ROOM_STATE);

    // Non-host attempting SET_ROOM_SETTINGS gets NOT_HOST.
    guest.send({
      type: MessageType.SET_ROOM_SETTINGS,
      ammoReloadMode: AmmoReloadMode.PER_SLOT,
      moveSpeedMode: MoveSpeedMode.FAST,
    });
    const notHostErr = await guest.nextOfType(MessageType.ERROR);
    expect(notHostErr.code).toBe(ErrorCode.NOT_HOST);

    // Host toggles settings; guest receives updated ROOM_STATE.
    host.send({
      type: MessageType.SET_ROOM_SETTINGS,
      ammoReloadMode: AmmoReloadMode.PER_SLOT,
      moveSpeedMode: MoveSpeedMode.FAST,
    });
    const perSlotState = await new Promise<RoomStateMessage>((resolve) => {
      const wait = async (): Promise<void> => {
        const rs = await guest.nextOfType(MessageType.ROOM_STATE);
        if (
          rs.ammoReloadMode === AmmoReloadMode.PER_SLOT &&
          rs.moveSpeedMode === MoveSpeedMode.FAST
        ) {
          resolve(rs);
          return;
        }
        await wait();
      };
      void wait();
    });
    expect(perSlotState.ammoReloadMode).toBe(AmmoReloadMode.PER_SLOT);
    expect(perSlotState.moveSpeedMode).toBe(MoveSpeedMode.FAST);

    host.send({
      type: MessageType.SET_ROOM_SETTINGS,
      ammoReloadMode: AmmoReloadMode.MAGAZINE,
      moveSpeedMode: MoveSpeedMode.MEDIUM,
    });
    const magState = await new Promise<RoomStateMessage>((resolve) => {
      const wait = async (): Promise<void> => {
        const rs = await guest.nextOfType(MessageType.ROOM_STATE);
        if (
          rs.ammoReloadMode === AmmoReloadMode.MAGAZINE &&
          rs.moveSpeedMode === MoveSpeedMode.MEDIUM
        ) {
          resolve(rs);
          return;
        }
        await wait();
      };
      void wait();
    });
    expect(magState.ammoReloadMode).toBe(AmmoReloadMode.MAGAZINE);
    expect(magState.moveSpeedMode).toBe(MoveSpeedMode.MEDIUM);

    // Start match in MAGAZINE mode; fire 1 shot then trigger manual RELOAD -> reloadProgress > 0.
    host.send({ type: MessageType.START_MATCH });
    await host.nextOfType(MessageType.SNAPSHOT);

    host.send({
      type: MessageType.PLAYER_INPUT,
      inputSeq: 1,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 0.5,
      flags: InputFlags.FIRE,
    });
    host.send({
      type: MessageType.PLAYER_INPUT,
      inputSeq: 2,
      moveX: 0,
      moveY: 0,
      aimAngle: 0,
      aimRangeRatio: 0.5,
      flags: InputFlags.RELOAD,
    });

    const reloadingSnap = await new Promise<SnapshotMessage>((resolve) => {
      const wait = async (): Promise<void> => {
        const snap = await host.nextOfType(MessageType.SNAPSHOT);
        const self = snap.brawlers.find((b) => b.slot === hostWelcome.slot);
        if (snap.lastProcessedInputSeq >= 2 && self && self.reloadProgress > 0) {
          resolve(snap);
          return;
        }
        await wait();
      };
      void wait();
    });
    const selfReloading = reloadingSnap.brawlers.find((b) => b.slot === hostWelcome.slot)!;
    expect(selfReloading.reloadProgress).toBeGreaterThan(0);
  });

  it('matchmakes quick-play rooms strictly by matching ammoReloadMode and moveSpeedMode', async () => {
    const { url, wsUrl } = await boot();
    const mmSlowMagRes = await fetch(`${url}/api/matchmake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ammoReloadMode: AmmoReloadMode.MAGAZINE,
        moveSpeedMode: MoveSpeedMode.SLOW,
      }),
    });
    expect(mmSlowMagRes.status).toBe(200);
    const mmSlowMag = (await mmSlowMagRes.json()) as MatchmakeResponse;
    expect(mmSlowMag.ammoReloadMode).toBe(AmmoReloadMode.MAGAZINE);
    expect(mmSlowMag.moveSpeedMode).toBe(MoveSpeedMode.SLOW);

    const mmFastPerSlotRes = await fetch(`${url}/api/matchmake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ammoReloadMode: AmmoReloadMode.PER_SLOT,
        moveSpeedMode: MoveSpeedMode.FAST,
      }),
    });
    expect(mmFastPerSlotRes.status).toBe(200);
    const mmFastPerSlot = (await mmFastPerSlotRes.json()) as MatchmakeResponse;
    expect(mmFastPerSlot.roomCode).not.toBe(mmSlowMag.roomCode);
    expect(mmFastPerSlot.ammoReloadMode).toBe(AmmoReloadMode.PER_SLOT);
    expect(mmFastPerSlot.moveSpeedMode).toBe(MoveSpeedMode.FAST);

    // Same settings should join the existing public room.
    const mmSlowMagSecondRes = await fetch(`${url}/api/matchmake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ammoReloadMode: AmmoReloadMode.MAGAZINE,
        moveSpeedMode: MoveSpeedMode.SLOW,
      }),
    });
    const mmSlowMagSecond = (await mmSlowMagSecondRes.json()) as MatchmakeResponse;
    expect(mmSlowMagSecond.roomCode).toBe(mmSlowMag.roomCode);

    // Join confirms WELCOME carries the matched quick-play settings.
    const c1 = await TestClient.connect(wsUrl);
    clients.push(c1);
    c1.send({
      type: MessageType.JOIN_ROOM,
      roomCode: mmSlowMag.roomCode,
      nickname: 'SlowMag',
      brawlerId: 0,
      playerToken: '',
    });
    const w1 = await c1.nextOfType(MessageType.WELCOME);
    expect(w1.ammoReloadMode).toBe(AmmoReloadMode.MAGAZINE);
    expect(w1.moveSpeedMode).toBe(MoveSpeedMode.SLOW);
  });
});
