import {
  AmmoReloadMode,
  type AmmoReloadModeValue,
  DEFAULT_MOVE_SPEED_MODE,
  type MoveSpeedModeValue,
  type CreateRoomResponse,
  type HealthResponse,
  type MatchmakeResponse,
} from '@pawbrawl/protocol';

export class ApiClient {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async checkHealth(): Promise<{ ok: true; data: HealthResponse; rttMs: number } | { ok: false }> {
    const start = performance.now();
    try {
      const controller = new AbortController();
      const timer = window.setTimeout(() => controller.abort(), 5000);
      const res = await fetch(`${this.baseUrl}/health`, { signal: controller.signal });
      window.clearTimeout(timer);
      if (!res.ok) return { ok: false };
      const data = (await res.json()) as HealthResponse;
      return { ok: true, data, rttMs: Math.round(performance.now() - start) };
    } catch {
      return { ok: false };
    }
  }

  async matchmake(
    ammoReloadMode: AmmoReloadModeValue = AmmoReloadMode.PER_SLOT,
    moveSpeedMode: MoveSpeedModeValue = DEFAULT_MOVE_SPEED_MODE,
  ): Promise<MatchmakeResponse> {
    const res = await fetch(`${this.baseUrl}/api/matchmake`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ammoReloadMode, moveSpeedMode }),
    });
    if (!res.ok) {
      throw new Error(`Matchmake failed (${res.status})`);
    }
    return (await res.json()) as MatchmakeResponse;
  }

  async createPrivateRoom(
    ammoReloadMode: AmmoReloadModeValue = AmmoReloadMode.PER_SLOT,
    moveSpeedMode: MoveSpeedModeValue = DEFAULT_MOVE_SPEED_MODE,
  ): Promise<CreateRoomResponse> {
    const res = await fetch(`${this.baseUrl}/api/rooms`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ammoReloadMode, moveSpeedMode }),
    });
    if (!res.ok) {
      throw new Error(`Create room failed (${res.status})`);
    }
    return (await res.json()) as CreateRoomResponse;
  }
}
