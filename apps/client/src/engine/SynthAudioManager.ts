const MUTE_KEY = 'pawbrawl.muted';

/**
 * Procedural Web Audio synthesizer for crisp zero-asset sound effects.
 */
export class SynthAudioManager {
  private ctx: AudioContext | null = null;
  private muted: boolean;

  constructor() {
    this.muted = localStorage.getItem(MUTE_KEY) === '1';
  }

  get isMuted(): boolean {
    return this.muted;
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    return this.muted;
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtor = window.AudioContext;
    if (AudioCtor) {
      this.ctx = new AudioCtor();
    }
  }

  playShot(): void {
    this.playTone(440, 210, 0.09, 'triangle', 0.08);
  }

  playSuper(): void {
    this.playTone(220, 660, 0.24, 'sawtooth', 0.11);
  }

  playHit(): void {
    this.playTone(180, 90, 0.07, 'square', 0.06);
  }

  playKill(): void {
    this.playTone(520, 880, 0.16, 'triangle', 0.12);
    setTimeout(() => {
      this.playTone(660, 1040, 0.18, 'triangle', 0.1);
    }, 90);
  }

  playPickup(): void {
    this.playTone(580, 920, 0.12, 'sine', 0.1);
  }

  playReload(): void {
    this.playTone(540, 680, 0.07, 'triangle', 0.08);
    setTimeout(() => {
      this.playTone(760, 1020, 0.09, 'sine', 0.09);
    }, 65);
  }

  playVictory(): void {
    const notes = [523, 659, 784, 1046];
    notes.forEach((freq, idx) => {
      setTimeout(() => {
        this.playTone(freq, freq, 0.16, 'triangle', 0.1);
      }, idx * 95);
    });
  }

  private playTone(
    startFreq: number,
    endFreq: number,
    durationSec: number,
    wave: OscillatorType,
    volume: number,
  ): void {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + durationSec);

    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  }
}
