export interface JoystickState {
  x: number; // -1..1
  y: number; // -1..1
  active: boolean;
  angle: number;
  magnitude: number;
}

export interface VirtualJoystickOptions {
  readonly className: string;
  readonly onPress?: (state: JoystickState) => void;
  readonly onRelease?: (state: JoystickState, wasTap: boolean) => void;
}

export class VirtualJoystick {
  readonly element: HTMLDivElement;
  readonly state: JoystickState = { x: 0, y: 0, active: false, angle: 0, magnitude: 0 };

  private readonly knob: HTMLDivElement;
  private maxRadius = 46;
  private readonly onPress: ((state: JoystickState) => void) | undefined;
  private readonly onRelease: ((state: JoystickState, wasTap: boolean) => void) | undefined;
  private pointerId: number | null = null;
  private originX = 0;
  private originY = 0;
  private maxDragSeen = 0;
  private downTimeMs = 0;

  constructor(options: VirtualJoystickOptions) {
    this.onPress = options.onPress;
    this.onRelease = options.onRelease;
    this.element = document.createElement('div');
    this.element.className = `joystick-zone ${options.className}`;
    this.knob = document.createElement('div');
    this.knob.className = 'joystick-knob';
    this.element.appendChild(this.knob);

    this.element.addEventListener('pointerdown', this.handleDown);
    this.element.addEventListener('pointermove', this.handleMove);
    this.element.addEventListener('pointerup', this.handleUp);
    this.element.addEventListener('pointercancel', this.handleUp);
  }

  reset(): void {
    this.pointerId = null;
    this.state.x = 0;
    this.state.y = 0;
    this.state.magnitude = 0;
    this.state.active = false;
    this.knob.style.transform = 'translate(0px, 0px)';
  }

  private readonly handleDown = (e: PointerEvent): void => {
    if (this.pointerId !== null) return;
    this.pointerId = e.pointerId;
    this.element.setPointerCapture(e.pointerId);
    const rect = this.element.getBoundingClientRect();
    this.originX = rect.left + rect.width / 2;
    this.originY = rect.top + rect.height / 2;
    this.maxRadius = Math.max(24, rect.width * 0.34);
    this.maxDragSeen = 0;
    this.downTimeMs = performance.now();
    this.state.active = true;
    this.updateFromPointer(e.clientX, e.clientY);
    this.onPress?.({ ...this.state });
  };

  private readonly handleMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    this.updateFromPointer(e.clientX, e.clientY);
  };

  private readonly handleUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    this.pointerId = null;
    const elapsedMs = performance.now() - this.downTimeMs;
    const wasTap = this.maxDragSeen < 12 && elapsedMs < 260;
    const releaseSnapshot: JoystickState = { ...this.state };

    this.state.x = 0;
    this.state.y = 0;
    this.state.magnitude = 0;
    this.state.active = false;
    this.knob.style.transform = 'translate(0px, 0px)';

    this.onRelease?.(releaseSnapshot, wasTap);
  };

  private updateFromPointer(clientX: number, clientY: number): void {
    const dx = clientX - this.originX;
    const dy = clientY - this.originY;
    const dist = Math.hypot(dx, dy);
    if (dist > this.maxDragSeen) this.maxDragSeen = dist;

    const clampedDist = Math.min(this.maxRadius, dist);
    const angle = dist > 0.001 ? Math.atan2(dy, dx) : this.state.angle;
    const knobX = Math.cos(angle) * clampedDist;
    const knobY = Math.sin(angle) * clampedDist;

    this.knob.style.transform = `translate(${knobX}px, ${knobY}px)`;
    this.state.x = knobX / this.maxRadius;
    this.state.y = knobY / this.maxRadius;
    this.state.angle = angle;
    this.state.magnitude = clampedDist / this.maxRadius;
  }

  destroy(): void {
    this.element.removeEventListener('pointerdown', this.handleDown);
    this.element.removeEventListener('pointermove', this.handleMove);
    this.element.removeEventListener('pointerup', this.handleUp);
    this.element.removeEventListener('pointercancel', this.handleUp);
  }
}
