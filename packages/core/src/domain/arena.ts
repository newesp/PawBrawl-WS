export const ARENA_SIZE = 1600;
export const TILE_SIZE = 40;
export const GRID_COLS = ARENA_SIZE / TILE_SIZE; // 40
export const GRID_ROWS = ARENA_SIZE / TILE_SIZE; // 40
export const ARENA_CENTER_X = ARENA_SIZE / 2;
export const ARENA_CENTER_Y = ARENA_SIZE / 2;
export const BRAWLER_RADIUS = 22;
export const CRATE_RADIUS = 22;
export const CUBE_RADIUS = 16;

export const TileKind = {
  EMPTY: 0,
  SOLID_WALL: 1,
  DESTRUCTIBLE_WALL: 2,
  BUSH: 3,
} as const;

export type TileKindValue = (typeof TileKind)[keyof typeof TileKind];

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface ArenaData {
  readonly cols: number;
  readonly rows: number;
  readonly tileSize: number;
  readonly tiles: Uint8Array;
  readonly spawns: readonly Vec2[];
  readonly crateSpawns: readonly Vec2[];
}

export function tileIndex(col: number, row: number): number {
  return row * GRID_COLS + col;
}

export function isWallTile(kind: number): boolean {
  return kind === TileKind.SOLID_WALL || kind === TileKind.DESTRUCTIBLE_WALL;
}

function fillRect(
  tiles: Uint8Array,
  col: number,
  row: number,
  w: number,
  h: number,
  kind: TileKindValue,
): void {
  for (let r = row; r < row + h; r++) {
    for (let c = col; c < col + w; c++) {
      if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) {
        tiles[tileIndex(c, r)] = kind;
      }
    }
  }
}

/**
 * Places a tile pattern symmetrically across all 4 quadrants.
 */
function fillMirrored(
  tiles: Uint8Array,
  col: number,
  row: number,
  w: number,
  h: number,
  kind: TileKindValue,
): void {
  fillRect(tiles, col, row, w, h, kind);
  fillRect(tiles, GRID_COLS - col - w, row, w, h, kind);
  fillRect(tiles, col, GRID_ROWS - row - h, w, h, kind);
  fillRect(tiles, GRID_COLS - col - w, GRID_ROWS - row - h, w, h, kind);
}

/**
 * Builds the default symmetric 40x40 Showdown Lite Arena (1600x1600 world units).
 */
export function createDefaultArena(): ArenaData {
  const tiles = new Uint8Array(GRID_COLS * GRID_ROWS);

  // Outer indestructible perimeter walls.
  fillRect(tiles, 0, 0, GRID_COLS, 1, TileKind.SOLID_WALL);
  fillRect(tiles, 0, GRID_ROWS - 1, GRID_COLS, 1, TileKind.SOLID_WALL);
  fillRect(tiles, 0, 0, 1, GRID_ROWS, TileKind.SOLID_WALL);
  fillRect(tiles, GRID_COLS - 1, 0, 1, GRID_ROWS, TileKind.SOLID_WALL);

  // Four quadrant solid cover pillars.
  fillMirrored(tiles, 7, 7, 3, 2, TileKind.SOLID_WALL);
  fillMirrored(tiles, 7, 9, 2, 2, TileKind.SOLID_WALL);

  // Mid-ring destructible brick walls (breakable by Rocket Bear / Astro Frog Super).
  fillMirrored(tiles, 14, 11, 3, 1, TileKind.DESTRUCTIBLE_WALL);
  fillMirrored(tiles, 11, 14, 1, 3, TileKind.DESTRUCTIBLE_WALL);

  // Center ambush bush cross & corner stealth patches.
  fillMirrored(tiles, 15, 16, 2, 3, TileKind.BUSH);
  fillMirrored(tiles, 16, 15, 3, 2, TileKind.BUSH);
  fillMirrored(tiles, 4, 15, 3, 4, TileKind.BUSH);
  fillMirrored(tiles, 15, 4, 4, 3, TileKind.BUSH);
  fillMirrored(tiles, 4, 4, 3, 3, TileKind.BUSH);

  // Inner corner solid blocks flanking central crate cluster.
  fillMirrored(tiles, 18, 12, 2, 1, TileKind.SOLID_WALL);
  fillMirrored(tiles, 12, 18, 1, 2, TileKind.SOLID_WALL);

  // 6 equidistant perimeter spawns.
  const spawnRadius = 600;
  const spawns: Vec2[] = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI * 2 * i) / 6 - Math.PI / 2;
    spawns.push({
      x: Math.round(ARENA_CENTER_X + Math.cos(angle) * spawnRadius),
      y: Math.round(ARENA_CENTER_Y + Math.sin(angle) * spawnRadius),
    });
  }

  // 12 Power Crate spawn locations: 4 central contested + 8 quadrant crates.
  const crateSpawns: Vec2[] = [
    { x: ARENA_CENTER_X - 48, y: ARENA_CENTER_Y - 48 },
    { x: ARENA_CENTER_X + 48, y: ARENA_CENTER_Y - 48 },
    { x: ARENA_CENTER_X - 48, y: ARENA_CENTER_Y + 48 },
    { x: ARENA_CENTER_X + 48, y: ARENA_CENTER_Y + 48 },
    { x: 420, y: 420 },
    { x: ARENA_SIZE - 420, y: 420 },
    { x: 420, y: ARENA_SIZE - 420 },
    { x: ARENA_SIZE - 420, y: ARENA_SIZE - 420 },
    { x: 300, y: ARENA_CENTER_Y },
    { x: ARENA_SIZE - 300, y: ARENA_CENTER_Y },
    { x: ARENA_CENTER_X, y: 300 },
    { x: ARENA_CENTER_X, y: ARENA_SIZE - 300 },
  ];

  return {
    cols: GRID_COLS,
    rows: GRID_ROWS,
    tileSize: TILE_SIZE,
    tiles,
    spawns,
    crateSpawns,
  };
}

export function getTileAtWorld(tiles: Uint8Array, x: number, y: number): TileKindValue {
  const col = Math.floor(x / TILE_SIZE);
  const row = Math.floor(y / TILE_SIZE);
  if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) {
    return TileKind.SOLID_WALL;
  }
  const value = tiles[tileIndex(col, row)];
  return (value ?? TileKind.SOLID_WALL) as TileKindValue;
}

export function resolveCircleArenaCollision(
  x: number,
  y: number,
  radius: number,
  tiles: Uint8Array,
): { x: number; y: number; collided: boolean } {
  let outX = Math.max(TILE_SIZE + radius, Math.min(ARENA_SIZE - TILE_SIZE - radius, x));
  let outY = Math.max(TILE_SIZE + radius, Math.min(ARENA_SIZE - TILE_SIZE - radius, y));
  let collided = outX !== x || outY !== y;

  const minCol = Math.max(0, Math.floor((outX - radius) / TILE_SIZE));
  const maxCol = Math.min(GRID_COLS - 1, Math.floor((outX + radius) / TILE_SIZE));
  const minRow = Math.max(0, Math.floor((outY - radius) / TILE_SIZE));
  const maxRow = Math.min(GRID_ROWS - 1, Math.floor((outY + radius) / TILE_SIZE));

  for (let row = minRow; row <= maxRow; row++) {
    for (let col = minCol; col <= maxCol; col++) {
      const kind = tiles[tileIndex(col, row)];
      if (kind === undefined || !isWallTile(kind)) {
        continue;
      }

      const rectMinX = col * TILE_SIZE;
      const rectMaxX = rectMinX + TILE_SIZE;
      const rectMinY = row * TILE_SIZE;
      const rectMaxY = rectMinY + TILE_SIZE;

      const closestX = Math.max(rectMinX, Math.min(outX, rectMaxX));
      const closestY = Math.max(rectMinY, Math.min(outY, rectMaxY));
      const dx = outX - closestX;
      const dy = outY - closestY;
      const distSq = dx * dx + dy * dy;

      if (distSq < radius * radius) {
        collided = true;
        if (distSq > 0.0001) {
          const dist = Math.sqrt(distSq);
          const overlap = radius - dist;
          outX += (dx / dist) * overlap;
          outY += (dy / dist) * overlap;
        } else {
          // Center sits inside tile: push out along nearest axis.
          const leftPen = outX - rectMinX + radius;
          const rightPen = rectMaxX - outX + radius;
          const topPen = outY - rectMinY + radius;
          const bottomPen = rectMaxY - outY + radius;
          const minPen = Math.min(leftPen, rightPen, topPen, bottomPen);
          if (minPen === leftPen) outX -= leftPen;
          else if (minPen === rightPen) outX += rightPen;
          else if (minPen === topPen) outY -= topPen;
          else outY += bottomPen;
        }
      }
    }
  }

  return { x: outX, y: outY, collided };
}
