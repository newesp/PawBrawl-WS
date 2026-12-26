/**
 * Fixed-capacity circular buffer used for snapshot interpolation buffers,
 * input prediction history, and network packet inspection logs.
 */
export class RingBuffer<T> {
  private readonly buffer: Array<T | undefined>;
  private readonly capacity: number;
  private head = 0; // next write position
  private count = 0;

  constructor(capacity: number) {
    if (capacity <= 0) {
      throw new Error('RingBuffer capacity must be positive.');
    }
    this.capacity = capacity;
    this.buffer = new Array<T | undefined>(capacity);
  }

  get length(): number {
    return this.count;
  }

  get maxCapacity(): number {
    return this.capacity;
  }

  push(item: T): void {
    this.buffer[this.head] = item;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count += 1;
    }
  }

  /**
   * Returns item ordered from oldest (index 0) to newest (index length - 1).
   */
  get(index: number): T | undefined {
    if (index < 0 || index >= this.count) {
      return undefined;
    }
    const start = (this.head - this.count + this.capacity) % this.capacity;
    return this.buffer[(start + index) % this.capacity];
  }

  oldest(): T | undefined {
    return this.get(0);
  }

  latest(): T | undefined {
    if (this.count === 0) {
      return undefined;
    }
    return this.buffer[(this.head - 1 + this.capacity) % this.capacity];
  }

  clear(): void {
    this.buffer.fill(undefined);
    this.head = 0;
    this.count = 0;
  }

  toArray(): T[] {
    const out: T[] = [];
    for (let i = 0; i < this.count; i++) {
      const item = this.get(i);
      if (item !== undefined) {
        out.push(item);
      }
    }
    return out;
  }
}
