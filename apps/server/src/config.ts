export interface ServerConfig {
  readonly port: number;
  readonly host: string;
  readonly allowedOrigins: readonly string[];
  readonly maxRooms: number;
  readonly rateLimitPerSec: number;
  readonly idleRoomTimeoutMs: number;
  readonly reconnectGraceMs: number;
  readonly quickPlayCountdownSec: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function loadServerConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  const rawOrigins = process.env.ALLOWED_ORIGINS?.trim();
  const allowedOrigins = rawOrigins
    ? rawOrigins
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
    : ['*'];

  return {
    port: overrides.port ?? parsePositiveInt(process.env.PORT, 3001),
    host: overrides.host ?? (process.env.HOST || '0.0.0.0'),
    allowedOrigins: overrides.allowedOrigins ?? allowedOrigins,
    maxRooms: overrides.maxRooms ?? parsePositiveInt(process.env.MAX_ROOMS, 30),
    rateLimitPerSec:
      overrides.rateLimitPerSec ?? parsePositiveInt(process.env.RATE_LIMIT_PER_SEC, 40),
    idleRoomTimeoutMs:
      overrides.idleRoomTimeoutMs ?? parsePositiveInt(process.env.IDLE_ROOM_TIMEOUT_MS, 300_000),
    reconnectGraceMs:
      overrides.reconnectGraceMs ?? parsePositiveInt(process.env.RECONNECT_GRACE_MS, 10_000),
    quickPlayCountdownSec:
      overrides.quickPlayCountdownSec ?? parsePositiveInt(process.env.QUICK_PLAY_COUNTDOWN_SEC, 5),
  };
}
