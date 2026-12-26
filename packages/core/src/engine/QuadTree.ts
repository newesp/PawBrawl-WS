export interface AABB {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface SpatialItem {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

function intersectsAABB(a: AABB, b: AABB): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function itemBounds(item: SpatialItem): AABB {
  return {
    x: item.x - item.radius,
    y: item.y - item.radius,
    w: item.radius * 2,
    h: item.radius * 2,
  };
}

function itemIntersectsAABB(item: SpatialItem, range: AABB): boolean {
  return (
    item.x + item.radius >= range.x &&
    item.x - item.radius <= range.x + range.w &&
    item.y + item.radius >= range.y &&
    item.y - item.radius <= range.y + range.h
  );
}

/**
 * QuadTree spatial partition for fast broad-phase collision queries.
 * Designed to be cleared and rebuilt cleanly each tick for dynamic entities.
 */
export class QuadTree<T extends SpatialItem> {
  private readonly bounds: AABB;
  private readonly capacity: number;
  private readonly maxDepth: number;
  private readonly depth: number;
  private readonly items: T[] = [];
  private children: [QuadTree<T>, QuadTree<T>, QuadTree<T>, QuadTree<T>] | null = null;

  constructor(bounds: AABB, capacity = 6, maxDepth = 5, depth = 0) {
    this.bounds = bounds;
    this.capacity = capacity;
    this.maxDepth = maxDepth;
    this.depth = depth;
  }

  clear(): void {
    this.items.length = 0;
    if (this.children !== null) {
      for (let i = 0; i < 4; i++) {
        this.children[i]?.clear();
      }
      this.children = null;
    }
  }

  insert(item: T): boolean {
    if (!itemIntersectsAABB(item, this.bounds)) {
      return false;
    }

    if (this.items.length < this.capacity || this.depth >= this.maxDepth) {
      this.items.push(item);
      return true;
    }

    if (this.children === null) {
      this.subdivide();
    }

    const itemBox = itemBounds(item);
    let insertedIntoChild = false;
    if (this.children !== null) {
      for (let i = 0; i < 4; i++) {
        const child = this.children[i];
        if (child && intersectsAABB(itemBox, child.bounds)) {
          if (child.insert(item)) {
            insertedIntoChild = true;
          }
        }
      }
    }

    if (!insertedIntoChild) {
      this.items.push(item);
    }
    return true;
  }

  query(range: AABB, out: T[] = []): T[] {
    if (!intersectsAABB(this.bounds, range)) {
      return out;
    }

    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (item && itemIntersectsAABB(item, range) && !out.includes(item)) {
        out.push(item);
      }
    }

    if (this.children !== null) {
      for (let i = 0; i < 4; i++) {
        this.children[i]?.query(range, out);
      }
    }

    return out;
  }

  queryCircle(cx: number, cy: number, radius: number, out: T[] = []): T[] {
    const candidates: T[] = [];
    this.query({ x: cx - radius, y: cy - radius, w: radius * 2, h: radius * 2 }, candidates);
    for (let i = 0; i < candidates.length; i++) {
      const item = candidates[i];
      if (!item) continue;
      const dx = item.x - cx;
      const dy = item.y - cy;
      const sumR = radius + item.radius;
      if (dx * dx + dy * dy <= sumR * sumR) {
        out.push(item);
      }
    }
    return out;
  }

  private subdivide(): void {
    const halfW = this.bounds.w / 2;
    const halfH = this.bounds.h / 2;
    const { x, y } = this.bounds;
    const nextDepth = this.depth + 1;

    this.children = [
      new QuadTree<T>({ x, y, w: halfW, h: halfH }, this.capacity, this.maxDepth, nextDepth),
      new QuadTree<T>(
        { x: x + halfW, y, w: halfW, h: halfH },
        this.capacity,
        this.maxDepth,
        nextDepth,
      ),
      new QuadTree<T>(
        { x, y: y + halfH, w: halfW, h: halfH },
        this.capacity,
        this.maxDepth,
        nextDepth,
      ),
      new QuadTree<T>(
        { x: x + halfW, y: y + halfH, w: halfW, h: halfH },
        this.capacity,
        this.maxDepth,
        nextDepth,
      ),
    ];

    // Push existing items down when possible so leaves stay tight.
    const existing = this.items.splice(0, this.items.length);
    for (let i = 0; i < existing.length; i++) {
      const item = existing[i];
      if (item) {
        const box = itemBounds(item);
        for (let c = 0; c < 4; c++) {
          const child = this.children[c];
          if (child && intersectsAABB(box, child.bounds)) {
            child.insert(item);
          }
        }
      }
    }
  }
}
