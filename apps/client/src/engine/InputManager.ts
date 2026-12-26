import { InputFlags } from '@pawbrawl/protocol';
import { VirtualJoystick } from './VirtualJoystick.js';

export interface SampledAim {
  readonly aimAngle: number;
  readonly aiming: boolean;
}

export interface SampledInput extends SampledAim {
  moveX: number;
  moveY: number;
  flags: number;
}

const AIM_DEADZONE = 0.18;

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
  private pendingSuperFlag = false;
  private pendingSuperAutoAim = false;
  private aimStickPendingShot = false;
  private aimStickPendingAutoAim = false;
  private aimStickPendingAngle = 0;
  private aimStickSampledWhileActive = false;
  private lastMobileAimAngle = 0;
  private joysticksVisible: boolean;
  private matchActive = false;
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
      onPress: (state) => {
        this.aimStickSampledWhileActive = false;
        this.aimStickPendingShot = true;
        this.aimStickPendingAutoAim = state.magnitude <= AIM_DEADZONE;
        this.aimStickPendingAngle = state.angle;
      },
      onRelease: (state) => {
        if (!this.aimStickSampledWhileActive) {
          this.aimStickPendingShot = true;
          this.aimStickPendingAutoAim = state.magnitude <= AIM_DEADZONE;
          this.aimStickPendingAngle = state.angle;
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
    window.addEventListener('blur', this.handleWindowBlur);
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pointermove', this.handlePointerMove);
    this.stageEl.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointerup', this.handlePointerUp);
    window.addEventListener('pointercancel', this.handlePointerUp);
    this.stageEl.addEventListener('contextmenu', this.handleContextMenu);
  }

  get isJoysticksVisible(): boolean {
    return this.joysticksVisible;
  }

  setJoysticksVisible(visible: boolean): void {
    this.joysticksVisible = visible;
    this.applyJoystickVisibility();
  }

  setMatchActive(active: boolean): void {
    this.matchActive = active;
    if (!active) {
      this.resetTransientInputs();
    }
    this.applyJoystickVisibility();
  }

  private resetTransientInputs(): void {
    this.keys.clear();
    this.mouseDown = false;
    this.moveStick.reset();
    this.aimStick.reset();
    this.aimStickPendingShot = false;
    this.aimStickPendingAutoAim = false;
    this.aimStickSampledWhileActive = false;
    this.pendingSuperFlag = false;
    this.pendingSuperAutoAim = false;
  }

  setSuperReady(ready: boolean): void {
    this.superBtn.classList.toggle('is-ready', ready);
  }

  private applyJoystickVisibility(): void {
    const show = this.joysticksVisible && this.matchActive;
    this.joystickLayer.classList.toggle('hidden', !show);
  }

  sampleAim(selfScreenX: number, selfScreenY: number, autoAimAngle?: number): SampledAim {
    if (!this.joysticksVisible) {
      return {
        aimAngle: Math.atan2(this.mouseScreenY - selfScreenY, this.mouseScreenX - selfScreenX),
        aiming: true,
      };
    }

    if (this.aimStick.state.active) {
      const aimAngle =
        this.aimStick.state.magnitude > AIM_DEADZONE
          ? this.aimStick.state.angle
          : (autoAimAngle ?? this.lastMobileAimAngle);
      return { aimAngle, aiming: true };
    }

    const aimAngle =
      this.moveStick.state.active && this.moveStick.state.magnitude > 0.15
        ? this.moveStick.state.angle
        : this.lastMobileAimAngle;
    return { aimAngle, aiming: false };
  }

  sample(selfScreenX: number, selfScreenY: number, autoAimAngle?: number): SampledInput {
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

    let flags = 0;
    let aimAngle = this.lastMobileAimAngle;
    let aiming = false;

    if (this.joysticksVisible) {
      if (this.aimStick.state.active) {
        this.aimStickSampledWhileActive = true;
        this.aimStickPendingShot = false;
        flags |= InputFlags.FIRE;
        aiming = true;
        if (this.aimStick.state.magnitude > AIM_DEADZONE) {
          aimAngle = this.aimStick.state.angle;
          this.lastMobileAimAngle = aimAngle;
        } else {
          flags |= InputFlags.AUTO_AIM;
          aimAngle = autoAimAngle ?? this.lastMobileAimAngle;
        }
      } else if (this.aimStickPendingShot) {
        this.aimStickPendingShot = false;
        flags |= InputFlags.FIRE;
        if (this.aimStickPendingAutoAim) {
          flags |= InputFlags.AUTO_AIM;
          aimAngle = autoAimAngle ?? this.lastMobileAimAngle;
        } else {
          aimAngle = this.aimStickPendingAngle;
          this.lastMobileAimAngle = aimAngle;
        }
      } else {
        if (this.moveStick.state.active && this.moveStick.state.magnitude > 0.15) {
          this.lastMobileAimAngle = this.moveStick.state.angle;
        }
        aimAngle = this.lastMobileAimAngle;
      }
    } else {
      aimAngle = Math.atan2(this.mouseScreenY - selfScreenY, this.mouseScreenX - selfScreenX);
      aiming = true;
    }

    if (this.mouseDown || this.keys.has('Space')) {
      flags |= InputFlags.FIRE;
    }
    if (this.pendingSuperFlag) {
      flags |= InputFlags.SUPER;
      if (this.pendingSuperAutoAim) {
        flags |= InputFlags.AUTO_AIM;
      }
      this.pendingSuperFlag = false;
      this.pendingSuperAutoAim = false;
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
    if (
      this.matchActive &&
      (e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight')
    ) {
      e.preventDefault();
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private readonly handleWindowBlur = (): void => {
    this.resetTransientInputs();
  };

  private readonly handleVisibilityChange = (): void => {
    if (document.hidden) {
      this.resetTransientInputs();
    }
  };

  private readonly handlePointerMove = (e: PointerEvent): void => {
    if (e.pointerType !== 'touch') {
      this.mouseScreenX = e.clientX;
      this.mouseScreenY = e.clientY;
    }
  };

  private readonly handlePointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') return;
    if (
      typeof document !== 'undefined' &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      typeof document.activeElement.blur === 'function'
    ) {
      document.activeElement.blur();
    }
    this.mouseScreenX = e.clientX;
    this.mouseScreenY = e.clientY;
    if (e.button === 0) {
      this.mouseDown = true;
    } else if (e.button === 2) {
      this.pendingSuperFlag = true;
    }
  };

  private readonly handlePointerUp = (e: PointerEvent): void => {
    if (e.type === 'pointercancel' || e.button === 0) {
      this.mouseDown = false;
    }
  };

  private readonly handleSuperTap = (e: PointerEvent): void => {
    e.stopPropagation();
    this.pendingSuperFlag = true;
    this.pendingSuperAutoAim =
      !this.aimStick.state.active || this.aimStick.state.magnitude <= AIM_DEADZONE;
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
    window.removeEventListener('blur', this.handleWindowBlur);
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pointermove', this.handlePointerMove);
    this.stageEl.removeEventListener('pointerdown', this.handlePointerDown);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('pointercancel', this.handlePointerUp);
    this.stageEl.removeEventListener('contextmenu', this.handleContextMenu);
    this.joystickLayer.remove();
  }
}
