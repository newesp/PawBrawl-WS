/**
 * Fixed-ceiling object pool to eliminate hot-loop GC allocations for
 * projectiles, particles, and floating combat text.
 */
export class ObjectPool<T> {
  private readonly factory: () => T;
  private readonly resetFn: (item: T) => void;
  private readonly maxSize: number;
  private readonly pool: T[] = [];
  private active = 0;

  constructor(factory: () => T, resetFn: (item: T) => void, initialSize = 0, maxSize = 256) {
    this.factory = factory;
    this.resetFn = resetFn;
    this.maxSize = maxSize;
    for (let i = 0; i < initialSize && i < maxSize; i++) {
      this.pool.push(this.factory());
    }
  }

  get activeCount(): number {
    return this.active;
  }

  get pooledCount(): number {
    return this.pool.length;
  }

  acquire(): T {
    this.active += 1;
    const reused = this.pool.pop();
    if (reused !== undefined) {
      return reused;
    }
    return this.factory();
  }

  release(item: T): void {
    if (this.active > 0) {
      this.active -= 1;
    }
    this.resetFn(item);
    if (this.pool.length < this.maxSize) {
      this.pool.push(item);
    }
  }

  resetPoolCount(activeItems: readonly T[]): void {
    for (let i = 0; i < activeItems.length; i++) {
      const item = activeItems[i];
      if (item !== undefined) {
        this.resetFn(item);
        if (this.pool.length < this.maxSize) {
          this.pool.push(item);
        }
      }
    }
    this.active = 0;
  }
}
