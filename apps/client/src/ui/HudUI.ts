import { ARENA_CENTER_X, ARENA_CENTER_Y, ARENA_SIZE, MAX_AMMO } from '@pawbrawl/core';
import type { SnapshotMessage } from '@pawbrawl/protocol';
import type { NetworkMetrics } from '../net/GameSocketClient.js';

export interface HudCallbacks {
  onToggleMute(): boolean;
  onToggleJoystick(): boolean;
  onCycleSpectate(): void;
  onLeaveMatch(): void;
}

export class HudUI {
  readonly element: HTMLDivElement;

  private readonly aliveChip: HTMLDivElement;
  private readonly timerChip: HTMLDivElement;
  private readonly modeChip: HTMLDivElement;
  private readonly minimap: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private readonly ammoFills: HTMLDivElement[] = [];
  private readonly superGauge: HTMLDivElement;
  private readonly spectateBar: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly debugPanel: HTMLDivElement;
  private readonly debugBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly joyBtn: HTMLButtonElement;

  private debugOpen = false;
  private toastTimer: number | null = null;
  private lastDebugRenderMs = 0;

  constructor(callbacks: HudCallbacks, initialMuted: boolean, initialJoyVisible: boolean) {
    this.element = document.createElement('div');
    this.element.className = 'hud-layer hidden';

    // Top-left chips
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left';
    this.aliveChip = document.createElement('div');
    this.aliveChip.className = 'hud-chip';
    this.timerChip = document.createElement('div');
    this.timerChip.className = 'hud-chip is-poison';
    this.modeChip = document.createElement('div');
    this.modeChip.className = 'hud-chip';
    topLeft.append(this.aliveChip, this.timerChip, this.modeChip);

    // Top-right controls + minimap
    const topRight = document.createElement('div');
    topRight.className = 'hud-top-right';
    const controls = document.createElement('div');
    controls.className = 'hud-controls';

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'hud-icon-btn';
    this.muteBtn.textContent = initialMuted ? '🔇' : '🔊';
    this.muteBtn.title = '靜音切換';
    this.muteBtn.addEventListener('click', () => {
      const muted = callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    this.joyBtn = document.createElement('button');
    this.joyBtn.type = 'button';
    this.joyBtn.className = `hud-icon-btn ${initialJoyVisible ? 'is-active' : ''}`;
    this.joyBtn.textContent = '🕹️';
    this.joyBtn.title = '虛擬搖桿開關';
    this.joyBtn.addEventListener('click', () => {
      const visible = callbacks.onToggleJoystick();
      this.joyBtn.classList.toggle('is-active', visible);
    });

    this.debugBtn = document.createElement('button');
    this.debugBtn.type = 'button';
    this.debugBtn.className = 'hud-icon-btn';
    this.debugBtn.textContent = 'NET';
    this.debugBtn.title = 'Network Debug HUD';
    this.debugBtn.addEventListener('click', () => {
      this.debugOpen = !this.debugOpen;
      this.debugBtn.classList.toggle('is-active', this.debugOpen);
      this.debugPanel.classList.toggle('hidden', !this.debugOpen);
    });

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'hud-icon-btn';
    leaveBtn.textContent = '離開';
    leaveBtn.addEventListener('click', () => {
      callbacks.onLeaveMatch();
    });

    controls.append(this.muteBtn, this.joyBtn, this.debugBtn, leaveBtn);

    this.minimap = document.createElement('canvas');
    this.minimap.className = 'minimap-canvas';
    this.minimap.width = 116;
    this.minimap.height = 116;
    this.minimapCtx = this.minimap.getContext('2d');

    topRight.append(controls, this.minimap);

    // Bottom center Ammo + Super
    const bottomCenter = document.createElement('div');
    bottomCenter.className = 'hud-bottom-center';
    const ammoPips = document.createElement('div');
    ammoPips.className = 'ammo-pips';
    for (let i = 0; i < MAX_AMMO; i++) {
      const pip = document.createElement('div');
      pip.className = 'ammo-pip';
      const fill = document.createElement('div');
      fill.className = 'ammo-fill';
      pip.appendChild(fill);
      ammoPips.appendChild(pip);
      this.ammoFills.push(fill);
    }

    this.superGauge = document.createElement('div');
    this.superGauge.className = 'super-gauge';
    this.superGauge.textContent = '0%';
    bottomCenter.append(ammoPips, this.superGauge);

    // Spectator bar
    this.spectateBar = document.createElement('div');
    this.spectateBar.className = 'spectate-bar hidden';
    const specLabel = document.createElement('span');
    specLabel.textContent = '觀戰模式 (Spectator)';
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.textContent = '切換目標';
    nextBtn.addEventListener('click', () => {
      callbacks.onCycleSpectate();
    });
    this.spectateBar.append(specLabel, nextBtn);

    // Toast banner
    this.toastEl = document.createElement('div');
    this.toastEl.className = 'toast-banner hidden';

    // Network Debug HUD
    this.debugPanel = document.createElement('div');
    this.debugPanel.className = 'debug-hud hidden';

    this.element.append(
      topLeft,
      topRight,
      bottomCenter,
      this.spectateBar,
      this.toastEl,
      this.debugPanel,
    );
  }

  setModeLabel(label: string): void {
    this.modeChip.textContent = label;
  }

  showToast(message: string, durationMs = 2000): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = null;
    }, durationMs);
  }

  update(
    snapshot: SnapshotMessage,
    localSlot: number,
    isSpectating: boolean,
    netMetrics: NetworkMetrics | null,
  ): void {
    this.aliveChip.innerHTML = `存活 <span class="accent">${snapshot.aliveCount}</span>`;
    this.timerChip.textContent = `⏱ ${Math.ceil(snapshot.remainingSec)}s`;
    this.spectateBar.classList.toggle('hidden', !isSpectating);

    const self = snapshot.brawlers.find((b) => b.slot === localSlot);
    if (self) {
      for (let i = 0; i < MAX_AMMO; i++) {
        const fill = this.ammoFills[i];
        if (!fill) continue;
        const pct = Math.max(0, Math.min(1, self.ammo - i)) * 100;
        fill.style.width = `${pct}%`;
      }
      const ready = self.superCharge >= 100;
      this.superGauge.classList.toggle('is-ready', ready);
      this.superGauge.textContent = ready ? 'SUPER' : `${Math.round(self.superCharge)}%`;
    }

    this.drawMinimap(snapshot, localSlot);

    if (this.debugOpen) {
      const now = performance.now();
      if (now - this.lastDebugRenderMs > 200) {
        this.lastDebugRenderMs = now;
        this.renderDebugHud(snapshot, netMetrics);
      }
    }
  }

  private drawMinimap(snapshot: SnapshotMessage, localSlot: number): void {
    const ctx = this.minimapCtx;
    if (!ctx) return;
    const size = this.minimap.width;
    const scale = size / ARENA_SIZE;
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#1e3a28';
    ctx.fillRect(0, 0, size, size);

    // Safe poison ring.
    ctx.strokeStyle = '#c084fc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(
      ARENA_CENTER_X * scale,
      ARENA_CENTER_Y * scale,
      snapshot.poisonRadius * scale,
      0,
      Math.PI * 2,
    );
    ctx.stroke();

    // Local dot.
    const self = snapshot.brawlers.find((b) => b.slot === localSlot);
    if (self) {
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(self.x * scale, self.y * scale, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private renderDebugHud(snapshot: SnapshotMessage, metrics: NetworkMetrics | null): void {
    if (!metrics) {
      this.debugPanel.innerHTML = `
        <div class="debug-title"><span>NETWORK DEBUG HUD</span><span>OFFLINE</span></div>
        <div class="debug-grid">
          <div><span>Tick:</span> <strong>${snapshot.serverTick}</strong></div>
          <div><span>Entities:</span> <strong>${snapshot.brawlers.length}</strong></div>
          <div><span>Projectiles:</span> <strong>${snapshot.projectiles.length}</strong></div>
          <div><span>Poison R:</span> <strong>${Math.round(snapshot.poisonRadius)}</strong></div>
        </div>
        <div>本地模擬模式（無 WebSocket 連線）</div>
      `;
      return;
    }

    const rows = metrics.recentPackets
      .slice(0, 6)
      .map(
        (p) => `
          <div class="packet-row">
            <span class="${p.dir === 'IN' ? 'dir-in' : 'dir-out'}">${p.dir}</span>
            ${p.info.msgName} #${p.info.seq} (${p.info.totalBytes}B)
            <span class="hex">${p.info.hexPreview}</span>
          </div>
        `,
      )
      .join('');

    this.debugPanel.innerHTML = `
      <div class="debug-title"><span>BINARY PROTOCOL HUD</span><span>${metrics.connected ? 'WS OPEN' : metrics.reconnecting ? 'RETRY' : 'CLOSED'}</span></div>
      <div class="debug-grid">
        <div><span>RTT:</span> <strong>${metrics.rttMs} ms</strong></div>
        <div><span>Tick:</span> <strong>${snapshot.serverTick}</strong></div>
        <div><span>Down:</span> <strong>${metrics.bytesInPerSec} B/s</strong></div>
        <div><span>Up:</span> <strong>${metrics.bytesOutPerSec} B/s</strong></div>
        <div><span>Snap:</span> <strong>${metrics.lastSnapshotBytes} B</strong></div>
        <div><span>SeqAck:</span> <strong>#${snapshot.lastProcessedInputSeq}</strong></div>
      </div>
      <div class="packet-log">${rows || '<div>等待封包...</div>'}</div>
    `;
  }

  show(): void {
    this.element.classList.remove('hidden');
  }

  hide(): void {
    this.element.classList.add('hidden');
  }
}
