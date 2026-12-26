import { InputFlags } from '@pawbrawl/protocol';
import { VirtualJoystick } from './VirtualJoystick.js';

export interface SampledInput {
  moveX: number;
  moveY: number;
  aimAngle: number;
  flags: number;
  aiming: boolean;
}

/**
 * Unifies desktop keyboard/mouse controls and mobile dual Virtual Joysticks.
 */
export class InputManager {
  readonly joystickLayer: HTMLDivElement;

  private readonly keys = new Set<string>();
  private readonly moveStick: VirtualJoystick;
  private readonly aimStick: VirtualJoystick;
  private readonly superBtn: HTMLButtonElement;

  private mouseScreenX = window.innerWidth / 2;
  private mouseScreenY = window.innerHeight / 2;
  private mouseDown = false;
  private pendingFireFlags = 0;
  private pendingSuperFlag = false;
  private pendingAimAngle = 0;
  private joysticksVisible: boolean;
  private readonly stageEl: HTMLElement;

  constructor(stageEl: HTMLElement) {
    this.stageEl = stageEl;
    const isTouchDevice =
      'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.innerWidth <= 820;
    this.joysticksVisible = isTouchDevice;

    this.joystickLayer = document.createElement('div');
    this.joystickLayer.className = 'joystick-layer';

    this.moveStick = new VirtualJoystick({ className: 'is-move' });
    this.aimStick = new VirtualJoystick({
      className: 'is-aim',
      onRelease: (state, wasTap) => {
        if (wasTap) {
          this.pendingFireFlags |= InputFlags.FIRE | InputFlags.AUTO_AIM;
        } else if (state.magnitude > 0.25) {
          this.pendingAimAngle = state.angle;
          this.pendingFireFlags |= InputFlags.FIRE;
        }
      },
    });

    this.superBtn = document.createElement('button');
    this.superBtn.type = 'button';
    this.superBtn.className = 'super-touch-btn';
    this.superBtn.textContent = 'SUPER';
    this.superBtn.addEventListener('pointerdown', this.handleSuperTap);

    this.joystickLayer.append(this.moveStick.element, this.aimStick.element, this.superBtn);
    this.applyJoystickVisibility();

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    this.stageEl.addEventListener('pointermove', this.handlePointerMove);
    this.stageEl.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.stageEl.addEventListener('contextmenu', this.handleContextMenu);
  }

  get isJoysticksVisible(): boolean {
    return this.joysticksVisible;
  }

  setJoysticksVisible(visible: boolean): void {
    this.joysticksVisible = visible;
    this.applyJoystickVisibility();
  }

  setSuperReady(ready: boolean): void {
    this.superBtn.classList.toggle('is-ready', ready);
  }

  private applyJoystickVisibility(): void {
    this.joystickLayer.classList.toggle('hidden', !this.joysticksVisible);
  }

  sample(selfScreenX: number, selfScreenY: number): SampledInput {
    let moveX = 0;
    let moveY = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveY -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveY += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveX += 1;

    if (this.moveStick.state.active) {
      moveX = this.moveStick.state.x;
      moveY = this.moveStick.state.y;
    }

    const mag = Math.hypot(moveX, moveY);
    if (mag > 1) {
      moveX /= mag;
      moveY /= mag;
    }

    let aimAngle = Math.atan2(this.mouseScreenY - selfScreenY, this.mouseScreenX - selfScreenX);
    let aiming = !this.joysticksVisible;
    if (this.aimStick.state.active && this.aimStick.state.magnitude > 0.15) {
      aimAngle = this.aimStick.state.angle;
      aiming = true;
    } else if (this.pendingFireFlags !== 0 && (this.pendingFireFlags & InputFlags.AUTO_AIM) === 0) {
      aimAngle = this.pendingAimAngle;
    }

    let flags = this.pendingFireFlags;
    this.pendingFireFlags = 0;

    if (this.mouseDown || this.keys.has('Space')) {
      flags |= InputFlags.FIRE;
    }
    if (this.pendingSuperFlag) {
      flags |= InputFlags.SUPER;
      this.pendingSuperFlag = false;
    }

    return { moveX, moveY, aimAngle, flags, aiming };
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'KeyQ' || e.code === 'KeyE') {
      this.pendingSuperFlag = true;
    }
    if (e.code === 'Space') {
      e.preventDefault();
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') {
      this.mouseScreenX = e.clientX;
      this.mouseScreenY = e.clientY;
    }
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType !== 'mouse') return;
    this.mouseScreenX = e.clientX;
    this.mouseScreenY = e.clientY;
    if (e.button === 0) {
      this.mouseDown = true;
    } else if (e.button === 2) {
      this.pendingSuperFlag = true;
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (e.button === 0) {
      this.mouseDown = false;
    }
  };

  private readonly handleSuperTap = (e: PointerEvent): void => {
    e.stopPropagation();
    this.pendingSuperFlag = true;
    this.pendingFireFlags |= InputFlags.AUTO_AIM;
  };

  private readonly handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  destroy(): void {
    this.moveStick.destroy();
    this.aimStick.destroy();
    this.superBtn.removeEventListener('pointerdown', this.handleSuperTap);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    this.stageEl.removeEventListener('pointermove', this.handlePointerMove);
    this.stageEl.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.stageEl.removeEventListener('contextmenu', this.handleContextMenu);
    this.joystickLayer.remove();
  }
}
