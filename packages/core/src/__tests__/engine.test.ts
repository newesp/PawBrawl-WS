import { describe, expect, it, vi } from 'vitest';
import { ObjectPool, QuadTree, RingBuffer, StateMachine, TypedEventBus } from '../index.js';

describe('@pawbrawl/core engine data structures', () => {
  it('ObjectPool acquires, resets, and reuses instances within maxSize', () => {
    let created = 0;
    const pool = new ObjectPool(
      () => {
        created += 1;
        return { value: 0 };
      },
      (item) => {
        item.value = 0;
      },
      1,
      2,
    );

    expect(created).toBe(1);
    expect(pool.pooledCount).toBe(1);

    const a = pool.acquire();
    a.value = 42;
    const b = pool.acquire();
    b.value = 99;
    expect(created).toBe(2);
    expect(pool.activeCount).toBe(2);

    pool.release(a);
    expect(a.value).toBe(0);
    expect(pool.activeCount).toBe(1);
    expect(pool.pooledCount).toBe(1);

    const reused = pool.acquire();
    expect(reused).toBe(a);
    expect(created).toBe(2);
  });

  it('QuadTree returns matching items from circular and AABB queries', () => {
    const qt = new QuadTree<{ id: number; x: number; y: number; radius: number }>(
      { x: 0, y: 0, w: 1000, h: 1000 },
      2,
      4,
    );

    for (let i = 0; i < 20; i++) {
      qt.insert({ id: i, x: i * 45 + 20, y: i * 45 + 20, radius: 15 });
    }

    const nearOrigin = qt.queryCircle(60, 60, 60);
    const ids = nearOrigin.map((item) => item.id).sort((a, b) => a - b);
    expect(ids).toContain(0);
    expect(ids).toContain(1);
    expect(ids).not.toContain(15);

    qt.clear();
    expect(qt.query({ x: 0, y: 0, w: 1000, h: 1000 })).toHaveLength(0);
  });

  it('RingBuffer wraps around preserving oldest-to-newest order', () => {
    const rb = new RingBuffer<number>(3);
    rb.push(1);
    rb.push(2);
    rb.push(3);
    rb.push(4);
    expect(rb.length).toBe(3);
    expect(rb.oldest()).toBe(2);
    expect(rb.latest()).toBe(4);
    expect(rb.toArray()).toEqual([2, 3, 4]);
    rb.clear();
    expect(rb.length).toBe(0);
    expect(rb.latest()).toBeUndefined();
  });

  it('TypedEventBus supports on, once, off, and emit', () => {
    const bus = new TypedEventBus<{ hit: { dmg: number }; done: void }>();
    const onHit = vi.fn();
    const onceHit = vi.fn();

    const unsub = bus.on('hit', onHit);
    bus.once('hit', onceHit);

    bus.emit('hit', { dmg: 100 });
    bus.emit('hit', { dmg: 200 });
    unsub();
    bus.emit('hit', { dmg: 300 });

    expect(onHit).toHaveBeenCalledTimes(2);
    expect(onceHit).toHaveBeenCalledTimes(1);
  });

  it('StateMachine transitions cleanly via onUpdate return value', () => {
    const log: string[] = [];
    const ctx = { hp: 100 };
    const fsm = new StateMachine<'IDLE' | 'FLEE', typeof ctx>(
      'IDLE',
      {
        IDLE: {
          onEnter: () => {
            log.push('enter:IDLE');
          },
          onUpdate: (c) => {
            if (c.hp < 30) return 'FLEE';
          },
          onExit: () => {
            log.push('exit:IDLE');
          },
        },
        FLEE: {
          onEnter: () => {
            log.push('enter:FLEE');
          },
        },
      },
      ctx,
    );

    fsm.update(ctx, 0.05);
    expect(fsm.currentState).toBe('IDLE');
    ctx.hp = 20;
    fsm.update(ctx, 0.05);
    expect(fsm.currentState).toBe('FLEE');
    expect(log).toEqual(['enter:IDLE', 'exit:IDLE', 'enter:FLEE']);
  });
});
