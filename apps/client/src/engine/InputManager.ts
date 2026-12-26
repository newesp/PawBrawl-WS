import { InputFlags } from '@pawbrawl/protocol';
import type { AutoAimTarget } from './interpolation.js';
import { VirtualJoystick } from './VirtualJoystick.js';

export interface SampledAim {
  readonly aimAngle: number;
  readonly aimRangeRatio: number;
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
  private pendingReloadFlag = false;
  private aimStickPendingShot = false;
  private aimStickPendingAutoAim = false;
  private aimStickPendingAngle = 0;
  private aimStickPendingRangeRatio = 1;
  private aimStickSampledWhileActive = false;
  private lastMobileAimAngle = 0;
  private lastMobileAimRangeRatio = 1;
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
        this.aimStickPendingRangeRatio =
          state.magnitude > AIM_DEADZONE ? this.resolveStickRangeRatio(state.magnitude) : 1;
      },
      onRelease: (state) => {
        if (!this.aimStickSampledWhileActive) {
          this.aimStickPendingShot = true;
          this.aimStickPendingAutoAim = state.magnitude <= AIM_DEADZONE;
          this.aimStickPendingAngle = state.angle;
          this.aimStickPendingRangeRatio =
            state.magnitude > AIM_DEADZONE ? this.resolveStickRangeRatio(state.magnitude) : 1;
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
    this.aimStickPendingRangeRatio = 1;
    this.aimStickSampledWhileActive = false;
    this.pendingSuperFlag = false;
    this.pendingSuperAutoAim = false;
    this.pendingReloadFlag = false;
  }

  private resolveStickRangeRatio(magnitude: number): number {
    return Math.max(0, Math.min(1, (magnitude - AIM_DEADZONE) / (1 - AIM_DEADZONE)));
  }

  private normalizeAutoAim(autoAim?: AutoAimTarget | number): AutoAimTarget | undefined {
    if (autoAim === undefined) return undefined;
    if (typeof autoAim === 'number') {
      return { angle: autoAim, rangeRatio: 1 };
    }
    return autoAim;
  }

  setSuperReady(ready: boolean): void {
    this.superBtn.classList.toggle('is-ready', ready);
  }

  private applyJoystickVisibility(): void {
    const show = this.joysticksVisible && this.matchActive;
    this.joystickLayer.classList.toggle('hidden', !show);
  }

  sampleAim(
    selfScreenX: number,
    selfScreenY: number,
    maxRangePx = 440,
    autoAim?: AutoAimTarget | number,
  ): SampledAim {
    if (!this.joysticksVisible) {
      const dx = this.mouseScreenX - selfScreenX;
      const dy = this.mouseScreenY - selfScreenY;
      return {
        aimAngle: Math.atan2(dy, dx),
        aimRangeRatio: Math.min(1, Math.hypot(dx, dy) / Math.max(1, maxRangePx)),
        aiming: true,
      };
    }

    const autoAimTarget = this.normalizeAutoAim(autoAim);
    if (this.aimStick.state.active) {
      if (this.aimStick.state.magnitude > AIM_DEADZONE) {
        return {
          aimAngle: this.aimStick.state.angle,
          aimRangeRatio: this.resolveStickRangeRatio(this.aimStick.state.magnitude),
          aiming: true,
        };
      }
      return {
        aimAngle: autoAimTarget?.angle ?? this.lastMobileAimAngle,
        aimRangeRatio: autoAimTarget?.rangeRatio ?? 1,
        aiming: true,
      };
    }

    const aimAngle =
      this.moveStick.state.active && this.moveStick.state.magnitude > 0.15
        ? this.moveStick.state.angle
        : this.lastMobileAimAngle;
    return { aimAngle, aimRangeRatio: this.lastMobileAimRangeRatio, aiming: false };
  }

  sample(
    selfScreenX: number,
    selfScreenY: number,
    maxRangePx = 440,
    autoAim?: AutoAimTarget | number,
  ): SampledInput {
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
    let aimRangeRatio = this.lastMobileAimRangeRatio;
    let aiming = false;
    const autoAimTarget = this.normalizeAutoAim(autoAim);

    if (this.joysticksVisible) {
      if (this.aimStick.state.active) {
        this.aimStickSampledWhileActive = true;
        this.aimStickPendingShot = false;
        flags |= InputFlags.FIRE;
        aiming = true;
        if (this.aimStick.state.magnitude > AIM_DEADZONE) {
          aimAngle = this.aimStick.state.angle;
          aimRangeRatio = this.resolveStickRangeRatio(this.aimStick.state.magnitude);
          this.lastMobileAimAngle = aimAngle;
          this.lastMobileAimRangeRatio = aimRangeRatio;
        } else {
          flags |= InputFlags.AUTO_AIM;
          aimAngle = autoAimTarget?.angle ?? this.lastMobileAimAngle;
          aimRangeRatio = autoAimTarget?.rangeRatio ?? 1;
        }
      } else if (this.aimStickPendingShot) {
        this.aimStickPendingShot = false;
        flags |= InputFlags.FIRE;
        if (this.aimStickPendingAutoAim) {
          flags |= InputFlags.AUTO_AIM;
          aimAngle = autoAimTarget?.angle ?? this.lastMobileAimAngle;
          aimRangeRatio = autoAimTarget?.rangeRatio ?? 1;
        } else {
          aimAngle = this.aimStickPendingAngle;
          aimRangeRatio = this.aimStickPendingRangeRatio;
          this.lastMobileAimAngle = aimAngle;
          this.lastMobileAimRangeRatio = aimRangeRatio;
        }
      } else {
        if (this.moveStick.state.active && this.moveStick.state.magnitude > 0.15) {
          this.lastMobileAimAngle = this.moveStick.state.angle;
        }
        aimAngle = this.lastMobileAimAngle;
        aimRangeRatio = this.lastMobileAimRangeRatio;
      }
    } else {
      const dx = this.mouseScreenX - selfScreenX;
      const dy = this.mouseScreenY - selfScreenY;
      aimAngle = Math.atan2(dy, dx);
      aimRangeRatio = Math.min(1, Math.hypot(dx, dy) / Math.max(1, maxRangePx));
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
    if (this.pendingReloadFlag) {
      flags |= InputFlags.RELOAD;
      this.pendingReloadFlag = false;
    }

    return { moveX, moveY, aimAngle, aimRangeRatio, flags, aiming };
  }

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'KeyQ' || e.code === 'KeyE') {
      this.pendingSuperFlag = true;
    }
    if (this.matchActive && e.code === 'KeyR') {
      this.pendingReloadFlag = true;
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
