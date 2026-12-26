import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputFlags } from '@pawbrawl/protocol';
import { InputManager } from '../engine/InputManager.js';

class FakeClassList {
  private readonly classes = new Set<string>();

  toggle(name: string, force?: boolean): boolean {
    if (force === undefined) {
      if (this.classes.has(name)) {
        this.classes.delete(name);
        return false;
      }
      this.classes.add(name);
      return true;
    }
    if (force) {
      this.classes.add(name);
      return true;
    }
    this.classes.delete(name);
    return false;
  }

  contains(name: string): boolean {
    return this.classes.has(name);
  }
}

class FakeElement extends EventTarget {
  className = '';
  type = '';
  textContent = '';
  readonly classList = new FakeClassList();
  readonly style: Record<string, string> = {};
  readonly children: FakeElement[] = [];

  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }

  appendChild(node: FakeElement): FakeElement {
    this.children.push(node);
    return node;
  }

  remove(): void {
    // no-op for detached test element
  }

  setPointerCapture(_pointerId: number): void {
    // no-op
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    return { left: 0, top: 0, width: 120, height: 120 };
  }
}

class FakeWindow extends EventTarget {
  innerWidth = 1280;
  innerHeight = 720;
}

class FakeDocument extends EventTarget {
  hidden = false;
  activeElement: FakeElement | null = null;
  readonly body = new FakeElement();

  createElement(_tag: string): FakeElement {
    return new FakeElement();
  }
}

class FakeInputElement extends FakeElement {}
class FakeTextAreaElement extends FakeElement {}

interface StubbedGlobals {
  win: FakeWindow;
  doc: FakeDocument;
  stageEl: FakeElement;
  restore: () => void;
}

function installDomStubs(): StubbedGlobals {
  const win = new FakeWindow();
  const doc = new FakeDocument();
  const stageEl = new FakeElement();

  vi.stubGlobal('window', win);
  vi.stubGlobal('document', doc);
  vi.stubGlobal('navigator', { maxTouchPoints: 0 });
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('HTMLInputElement', FakeInputElement);
  vi.stubGlobal('HTMLTextAreaElement', FakeTextAreaElement);

  return {
    win,
    doc,
    stageEl,
    restore: () => {
      vi.unstubAllGlobals();
    },
  };
}

function makeKeyEvent(
  type: 'keydown' | 'keyup',
  code: string,
  target?: FakeElement,
): Event & { code: string; defaultPrevented: boolean } {
  const ev = new Event(type, { cancelable: true });
  Object.defineProperty(ev, 'code', { value: code });
  if (target) {
    Object.defineProperty(ev, 'target', { value: target });
  }
  return ev as Event & { code: string; defaultPrevented: boolean };
}

function makePointerEvent(
  type: 'pointermove' | 'pointerdown' | 'pointerup' | 'pointercancel',
  init: { pointerType?: string; clientX?: number; clientY?: number; button?: number },
): Event {
  const ev = new Event(type, { cancelable: true });
  Object.defineProperty(ev, 'pointerType', { value: init.pointerType ?? 'mouse' });
  Object.defineProperty(ev, 'clientX', { value: init.clientX ?? 0 });
  Object.defineProperty(ev, 'clientY', { value: init.clientY ?? 0 });
  Object.defineProperty(ev, 'button', { value: init.button ?? 0 });
  return ev;
}

describe('@pawbrawl/client InputManager', () => {
  let env: StubbedGlobals | null = null;
  let input: InputManager | null = null;

  afterEach(() => {
    input?.destroy();
    input = null;
    env?.restore();
    env = null;
  });

  it('clears held keys and mouseDown when window loses focus so brawler never drifts', () => {
    env = installDomStubs();
    input = new InputManager(env.stageEl as unknown as HTMLElement);
    input.setMatchActive(true);

    env.win.dispatchEvent(makeKeyEvent('keydown', 'ArrowRight'));
    env.stageEl.dispatchEvent(
      makePointerEvent('pointerdown', {
        pointerType: 'mouse',
        button: 0,
        clientX: 700,
        clientY: 360,
      }),
    );

    const beforeBlur = input.sample(640, 360);
    expect(beforeBlur.moveX).toBe(1);
    expect(beforeBlur.flags & InputFlags.FIRE).not.toBe(0);

    // User clicks outside the browser window -> blur fires without keyup/pointerup.
    env.win.dispatchEvent(new Event('blur'));

    const afterBlur = input.sample(640, 360);
    expect(afterBlur.moveX).toBe(0);
    expect(afterBlur.moveY).toBe(0);
    expect(afterBlur.flags & InputFlags.FIRE).toBe(0);
  });

  it('clears held keys on visibilitychange hidden and setMatchActive(false)', () => {
    env = installDomStubs();
    input = new InputManager(env.stageEl as unknown as HTMLElement);
    input.setMatchActive(true);

    env.win.dispatchEvent(makeKeyEvent('keydown', 'ArrowUp'));
    expect(input.sample(640, 360).moveY).toBe(-1);

    env.doc.hidden = true;
    env.doc.dispatchEvent(new Event('visibilitychange'));
    expect(input.sample(640, 360).moveY).toBe(0);

    env.doc.hidden = false;
    env.win.dispatchEvent(makeKeyEvent('keydown', 'ArrowLeft'));
    expect(input.sample(640, 360).moveX).toBe(-1);

    input.setMatchActive(false);
    expect(input.sample(640, 360).moveX).toBe(0);
  });

  it('tracks pointermove on window even when cursor is over HUD overlays and provides side-effect-free sampleAim', () => {
    env = installDomStubs();
    input = new InputManager(env.stageEl as unknown as HTMLElement);
    input.setMatchActive(true);

    // Queue a Super press to verify sampleAim does not consume one-shot flags.
    env.win.dispatchEvent(makeKeyEvent('keydown', 'KeyQ'));

    // Pointer moves over a sibling HUD overlay -> window receives pointermove, stageEl does not.
    env.win.dispatchEvent(
      makePointerEvent('pointermove', { pointerType: 'mouse', clientX: 840, clientY: 360 }),
    );
    const rightAim = input.sampleAim(640, 360);
    expect(rightAim.aiming).toBe(true);
    expect(rightAim.aimAngle).toBeCloseTo(0, 3);

    env.win.dispatchEvent(
      makePointerEvent('pointermove', { pointerType: 'mouse', clientX: 640, clientY: 560 }),
    );
    const downAim = input.sampleAim(640, 360);
    expect(downAim.aimAngle).toBeCloseTo(Math.PI / 2, 3);

    // Super flag must still be intact for fixedUpdate's sample().
    const sampled = input.sample(640, 360);
    expect(sampled.flags & InputFlags.SUPER).not.toBe(0);
  });

  it('prevents default browser action on arrow keys only during an active match', () => {
    env = installDomStubs();
    input = new InputManager(env.stageEl as unknown as HTMLElement);

    const inLobby = makeKeyEvent('keydown', 'ArrowDown');
    env.win.dispatchEvent(inLobby);
    expect(inLobby.defaultPrevented).toBe(false);

    input.setMatchActive(true);
    const inMatch = makeKeyEvent('keydown', 'ArrowDown');
    env.win.dispatchEvent(inMatch);
    expect(inMatch.defaultPrevented).toBe(true);

    // Typing inside an input element must never be hijacked.
    const inTextInput = makeKeyEvent('keydown', 'ArrowDown', new FakeInputElement());
    env.win.dispatchEvent(inTextInput);
    expect(inTextInput.defaultPrevented).toBe(false);
  });

  it('computes desktop aimRangeRatio from cursor distance with clamping', () => {
    env = installDomStubs();
    input = new InputManager(env.stageEl as unknown as HTMLElement);
    input.setMatchActive(true);

    // 220px to the right with maxRangePx = 440 -> ratio 0.5
    env.win.dispatchEvent(
      makePointerEvent('pointermove', { pointerType: 'mouse', clientX: 860, clientY: 360 }),
    );
    expect(input.sampleAim(640, 360, 440).aimRangeRatio).toBeCloseTo(0.5, 4);
    expect(input.sample(640, 360, 440).aimRangeRatio).toBeCloseTo(0.5, 4);

    // Beyond maxRangePx (600px away) -> clamped to 1.0
    env.win.dispatchEvent(
      makePointerEvent('pointermove', { pointerType: 'mouse', clientX: 1240, clientY: 360 }),
    );
    expect(input.sampleAim(640, 360, 440).aimRangeRatio).toBe(1);
    expect(input.sample(640, 360, 440).aimRangeRatio).toBe(1);
  });

  it('sets InputFlags.RELOAD on KeyR only during active match and sampleAim does not consume it', () => {
    env = installDomStubs();
    input = new InputManager(env.stageEl as unknown as HTMLElement);

    // In lobby (matchActive = false) -> KeyR is ignored.
    env.win.dispatchEvent(makeKeyEvent('keydown', 'KeyR'));
    expect(input.sample(640, 360).flags & InputFlags.RELOAD).toBe(0);

    input.setMatchActive(true);

    // Typing R inside an input element -> ignored.
    env.win.dispatchEvent(makeKeyEvent('keydown', 'KeyR', new FakeInputElement()));
    expect(input.sample(640, 360).flags & InputFlags.RELOAD).toBe(0);

    // Pressing R during active match -> queued, NOT consumed by sampleAim, consumed once by sample.
    env.win.dispatchEvent(makeKeyEvent('keydown', 'KeyR'));
    input.sampleAim(640, 360);
    const first = input.sample(640, 360);
    expect(first.flags & InputFlags.RELOAD).not.toBe(0);
    const second = input.sample(640, 360);
    expect(second.flags & InputFlags.RELOAD).toBe(0);
  });
});
