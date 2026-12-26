import {
  ARENA_CENTER_X,
  ARENA_CENTER_Y,
  ARENA_SIZE,
  GRID_COLS,
  GRID_ROWS,
  MAX_AMMO,
  TILE_SIZE,
  TileKind,
  tileIndex,
} from '@pawbrawl/core';
import { AmmoReloadMode, type AmmoReloadModeValue, type SnapshotMessage } from '@pawbrawl/protocol';
import type { NetworkMetrics } from '../net/GameSocketClient.js';

export interface HudCallbacks {
  onToggleMute(): boolean;
  onToggleJoystick(): boolean;
  onToggleFullscreen(): void;
  onCycleSpectate(): void;
  onLeaveMatch(): void;
}

interface ControlHint {
  readonly keys: string;
  readonly action: string;
}

export class HudUI {
  readonly element: HTMLDivElement;

  private readonly aliveChip: HTMLDivElement;
  private readonly timerChip: HTMLDivElement;
  private readonly modeChip: HTMLDivElement;
  private readonly minimap: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D | null;
  private readonly terrainCanvas: HTMLCanvasElement;
  private readonly terrainCtx: CanvasRenderingContext2D | null;
  private lastTerrainHash = -1;
  private readonly ammoPipsEl: HTMLDivElement;
  private readonly ammoStatusEl: HTMLDivElement;
  private readonly ammoFills: HTMLDivElement[] = [];
  private readonly superGauge: HTMLDivElement;
  private readonly superKeyHint: HTMLDivElement;
  private readonly spectateBar: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly controlsPanel: HTMLDivElement;
  private readonly helpBtn: HTMLButtonElement;
  private readonly debugPanel: HTMLDivElement;
  private readonly debugBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly joyBtn: HTMLButtonElement;
  private readonly fsBtn: HTMLButtonElement | null;

  private ammoReloadMode: AmmoReloadModeValue = AmmoReloadMode.PER_SLOT;
  private reloadFlashTimer: number | null = null;
  private helpOpen = false;
  private debugOpen = false;
  private toastTimer: number | null = null;
  private lastDebugRenderMs = 0;

  constructor(
    callbacks: HudCallbacks,
    initialMuted: boolean,
    initialJoyVisible: boolean,
    fullscreenSupported: boolean,
    initialFullscreen: boolean,
  ) {
    this.element = document.createElement('div');
    this.element.className = `hud-layer hidden ${initialJoyVisible ? 'has-joysticks' : ''}`;

    // Top-left chips
    const topLeft = document.createElement('div');
    topLeft.className = 'hud-top-left';
    this.aliveChip = document.createElement('div');
    this.aliveChip.className = 'hud-chip';
    this.timerChip = document.createElement('div');
    this.timerChip.className = 'hud-chip is-poison';
    this.modeChip = document.createElement('div');
    this.modeChip.className = 'hud-chip is-mode';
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
      this.element.classList.toggle('has-joysticks', visible);
      if (this.helpOpen) {
        this.renderControlsPanel();
      }
    });

    if (fullscreenSupported) {
      this.fsBtn = document.createElement('button');
      this.fsBtn.type = 'button';
      this.fsBtn.className = `hud-icon-btn ${initialFullscreen ? 'is-active' : ''}`;
      this.fsBtn.textContent = '⛶';
      this.fsBtn.title = '全螢幕切換';
      this.fsBtn.setAttribute('aria-label', '全螢幕切換');
      this.fsBtn.addEventListener('click', () => {
        callbacks.onToggleFullscreen();
      });
    } else {
      this.fsBtn = null;
    }

    this.helpBtn = document.createElement('button');
    this.helpBtn.type = 'button';
    this.helpBtn.className = 'hud-icon-btn';
    this.helpBtn.textContent = '?';
    this.helpBtn.title = '操作說明';
    this.helpBtn.setAttribute('aria-label', '操作說明');
    this.helpBtn.setAttribute('aria-expanded', 'false');
    this.helpBtn.addEventListener('click', () => {
      this.setHelpOpen(!this.helpOpen);
    });

    this.debugBtn = document.createElement('button');
    this.debugBtn.type = 'button';
    this.debugBtn.className = 'hud-icon-btn';
    this.debugBtn.textContent = 'NET';
    this.debugBtn.title = 'Network Debug HUD';
    this.debugBtn.addEventListener('click', () => {
      this.debugOpen = !this.debugOpen;
      if (this.debugOpen && this.helpOpen) {
        this.setHelpOpen(false);
      }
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

    controls.append(this.muteBtn, this.joyBtn);
    if (this.fsBtn) {
      controls.append(this.fsBtn);
    }
    controls.append(this.helpBtn, this.debugBtn, leaveBtn);

    this.minimap = document.createElement('canvas');
    this.minimap.className = 'minimap-canvas';
    this.minimap.width = 116;
    this.minimap.height = 116;
    this.minimapCtx = this.minimap.getContext('2d');

    this.terrainCanvas = document.createElement('canvas');
    this.terrainCanvas.width = 116;
    this.terrainCanvas.height = 116;
    this.terrainCtx = this.terrainCanvas.getContext('2d');

    topRight.append(controls, this.minimap);

    // Bottom center Ammo + Super
    const bottomCenter = document.createElement('div');
    bottomCenter.className = 'hud-bottom-center';
    const ammoWrap = document.createElement('div');
    ammoWrap.className = 'ammo-wrap';

    this.ammoStatusEl = document.createElement('div');
    this.ammoStatusEl.className = 'ammo-status hidden';

    this.ammoPipsEl = document.createElement('div');
    this.ammoPipsEl.className = 'ammo-pips';
    for (let i = 0; i < MAX_AMMO; i++) {
      const pip = document.createElement('div');
      pip.className = 'ammo-pip';
      const fill = document.createElement('div');
      fill.className = 'ammo-fill';
      pip.appendChild(fill);
      this.ammoPipsEl.appendChild(pip);
      this.ammoFills.push(fill);
    }
    ammoWrap.append(this.ammoStatusEl, this.ammoPipsEl);

    const superWrap = document.createElement('div');
    superWrap.className = 'super-wrap';

    this.superGauge = document.createElement('div');
    this.superGauge.className = 'super-gauge';
    this.superGauge.textContent = '0%';

    this.superKeyHint = document.createElement('div');
    this.superKeyHint.className = 'super-key-hint';
    this.superKeyHint.textContent = 'Q / 右鍵';

    superWrap.append(this.superGauge, this.superKeyHint);
    bottomCenter.append(ammoWrap, superWrap);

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

    // Controls Help Card
    this.controlsPanel = document.createElement('div');
    this.controlsPanel.className = 'controls-hud hidden';
    this.renderControlsPanel();

    // Network Debug HUD
    this.debugPanel = document.createElement('div');
    this.debugPanel.className = 'debug-hud hidden';

    this.element.append(
      topLeft,
      topRight,
      bottomCenter,
      this.spectateBar,
      this.toastEl,
      this.controlsPanel,
      this.debugPanel,
    );
  }

  private setHelpOpen(open: boolean): void {
    this.helpOpen = open;
    if (open && this.debugOpen) {
      this.debugOpen = false;
      this.debugBtn.classList.remove('is-active');
      this.debugPanel.classList.add('hidden');
    }
    this.helpBtn.classList.toggle('is-active', open);
    this.helpBtn.setAttribute('aria-expanded', String(open));
    this.controlsPanel.classList.toggle('hidden', !open);
    if (open) {
      this.renderControlsPanel();
    }
  }

  private isTouchControls(): boolean {
    return this.element.classList.contains('has-joysticks');
  }

  private renderControlsPanel(): void {
    const isTouch = this.isTouchControls();
    const isMagazine = this.ammoReloadMode === AmmoReloadMode.MAGAZINE;
    const hints: ControlHint[] = isTouch
      ? [
          { keys: '左搖桿', action: '移動' },
          { keys: '右搖桿', action: '短點自動瞄準／拖曳瞄準與控距' },
          { keys: 'SUPER 按鈕', action: '施放 Super（滿 100%）' },
          ...(isMagazine
            ? [{ keys: '自動換彈', action: `打空或停火 1.5s 補滿 ${MAX_AMMO} 發` }]
            : []),
        ]
      : [
          { keys: 'WASD / 方向鍵', action: '移動' },
          { keys: '滑鼠移動', action: '瞄準（投擲角可依距離控落點）' },
          { keys: '左鍵 / Space', action: '普通攻擊' },
          { keys: 'Q / E / 右鍵', action: '施放 Super（滿 100%）' },
          ...(isMagazine ? [{ keys: 'R', action: '手動整匣換彈（停火 1.5s 自動）' }] : []),
        ];

    this.controlsPanel.innerHTML = '';

    const header = document.createElement('div');
    header.className = 'controls-title';
    const title = document.createElement('span');
    title.textContent = isTouch ? '觸控操作說明' : '鍵盤／滑鼠操作說明';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'controls-close-btn';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '關閉操作說明');
    closeBtn.addEventListener('click', () => {
      this.setHelpOpen(false);
    });
    header.append(title, closeBtn);

    const list = document.createElement('ul');
    list.className = 'controls-list';
    for (const hint of hints) {
      const li = document.createElement('li');
      const kbd = document.createElement('kbd');
      kbd.textContent = hint.keys;
      const desc = document.createElement('span');
      desc.textContent = hint.action;
      li.append(kbd, desc);
      list.appendChild(li);
    }

    this.controlsPanel.append(header, list);
  }

  setModeLabel(label: string): void {
    this.modeChip.textContent = label;
  }

  setAmmoReloadMode(mode: AmmoReloadModeValue): void {
    this.ammoReloadMode = mode;
    if (mode === AmmoReloadMode.PER_SLOT) {
      this.ammoPipsEl.classList.remove('is-reloading');
      this.ammoStatusEl.classList.add('hidden');
      this.ammoStatusEl.classList.remove('is-reloading');
    }
    if (this.helpOpen) {
      this.renderControlsPanel();
    }
  }

  triggerReloadFlash(): void {
    this.ammoPipsEl.classList.add('is-reload-flash');
    if (this.reloadFlashTimer !== null) {
      window.clearTimeout(this.reloadFlashTimer);
    }
    this.reloadFlashTimer = window.setTimeout(() => {
      this.ammoPipsEl.classList.remove('is-reload-flash');
      this.reloadFlashTimer = null;
    }, 260);
  }

  setFullscreenState(active: boolean): void {
    if (!this.fsBtn) return;
    this.fsBtn.classList.toggle('is-active', active);
    this.fsBtn.title = active ? '離開全螢幕' : '進入全螢幕';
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
    tiles?: Uint8Array,
  ): void {
    this.aliveChip.innerHTML = `存活 <span class="accent">${snapshot.aliveCount}</span>`;
    this.timerChip.textContent = `⏱ ${Math.ceil(snapshot.remainingSec)}s`;
    this.spectateBar.classList.toggle('hidden', !isSpectating);

    const self = snapshot.brawlers.find((b) => b.slot === localSlot);
    if (self) {
      const isReloading = self.reloadProgress > 0;
      this.ammoPipsEl.classList.toggle('is-reloading', isReloading);
      for (let i = 0; i < MAX_AMMO; i++) {
        const fill = this.ammoFills[i];
        if (!fill) continue;
        const pct = isReloading
          ? Math.max(0, Math.min(1, self.reloadProgress * MAX_AMMO - i)) * 100
          : Math.max(0, Math.min(1, self.ammo - i)) * 100;
        fill.style.width = `${pct}%`;
      }

      if (isReloading) {
        this.ammoStatusEl.textContent = '換彈中...';
        this.ammoStatusEl.classList.remove('hidden');
        this.ammoStatusEl.classList.add('is-reloading');
      } else if (
        this.ammoReloadMode === AmmoReloadMode.MAGAZINE &&
        self.ammo < MAX_AMMO &&
        !this.isTouchControls()
      ) {
        this.ammoStatusEl.textContent = 'R 換彈';
        this.ammoStatusEl.classList.remove('hidden', 'is-reloading');
      } else {
        this.ammoStatusEl.classList.add('hidden');
        this.ammoStatusEl.classList.remove('is-reloading');
      }

      const ready = self.superCharge >= 100;
      this.superGauge.classList.toggle('is-ready', ready);
      this.superKeyHint.classList.toggle('is-ready', ready);
      this.superGauge.textContent = ready ? 'SUPER' : `${Math.round(self.superCharge)}%`;
    } else {
      this.ammoPipsEl.classList.remove('is-reloading');
      this.ammoStatusEl.classList.add('hidden');
      this.ammoStatusEl.classList.remove('is-reloading');
      for (let i = 0; i < MAX_AMMO; i++) {
        const fill = this.ammoFills[i];
        if (fill) fill.style.width = '0%';
      }
      this.superGauge.classList.remove('is-ready');
      this.superKeyHint.classList.remove('is-ready');
      this.superGauge.textContent = '0%';
    }

    if (tiles) {
      this.syncTerrainLayer(tiles);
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

  private syncTerrainLayer(tiles: Uint8Array): void {
    let hash = 0;
    for (let i = 0; i < tiles.length; i++) {
      const v = tiles[i];
      if (v !== undefined && v !== TileKind.EMPTY) {
        hash = (hash * 31 + i + v) | 0;
      }
    }
    if (hash === this.lastTerrainHash) return;
    this.lastTerrainHash = hash;

    const ctx = this.terrainCtx;
    if (!ctx) return;
    const size = this.terrainCanvas.width;
    const scale = size / ARENA_SIZE;
    const cell = TILE_SIZE * scale;

    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = 'rgba(15, 36, 26, 0.55)';
    ctx.fillRect(0, 0, size, size);

    for (let row = 0; row < GRID_ROWS; row++) {
      for (let col = 0; col < GRID_COLS; col++) {
        const kind = tiles[tileIndex(col, row)];
        if (kind === TileKind.EMPTY || kind === undefined) continue;
        if (kind === TileKind.BUSH) {
          ctx.fillStyle = 'rgba(34, 139, 64, 0.65)';
        } else if (kind === TileKind.SOLID_WALL) {
          ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
        } else if (kind === TileKind.DESTRUCTIBLE_WALL) {
          ctx.fillStyle = 'rgba(224, 138, 79, 0.8)';
        }
        ctx.fillRect(col * cell, row * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
  }

  private drawMinimap(snapshot: SnapshotMessage, localSlot: number): void {
    const ctx = this.minimapCtx;
    if (!ctx) return;
    const size = this.minimap.width;
    const scale = size / ARENA_SIZE;
    const centerX = ARENA_CENTER_X * scale;
    const centerY = ARENA_CENTER_Y * scale;

    ctx.clearRect(0, 0, size, size);
    if (this.lastTerrainHash !== -1) {
      ctx.drawImage(this.terrainCanvas, 0, 0);
    } else {
      ctx.fillStyle = 'rgba(15, 36, 26, 0.55)';
      ctx.fillRect(0, 0, size, size);
    }

    // Translucent purple poison mask outside the safe radius + safe ring outline.
    const safeR = Math.max(0, snapshot.poisonRadius * scale);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, size, size);
    ctx.arc(centerX, centerY, safeR, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(126, 34, 206, 0.36)';
    ctx.fill('evenodd');
    ctx.restore();

    ctx.strokeStyle = 'rgba(192, 132, 252, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(centerX, centerY, safeR, 0, Math.PI * 2);
    ctx.stroke();

    // Subtle safe-zone center marker.
    ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.fillRect(centerX - 1, centerY - 1, 2, 2);

    // Power crates (amber squares).
    ctx.fillStyle = '#f59e0b';
    for (let i = 0; i < snapshot.crates.length; i++) {
      const crate = snapshot.crates[i];
      if (!crate) continue;
      ctx.fillRect(crate.x * scale - 1.5, crate.y * scale - 1.5, 3, 3);
    }

    // Dropped power cubes (bright emerald dots).
    ctx.fillStyle = '#4ade80';
    for (let i = 0; i < snapshot.cubes.length; i++) {
      const cube = snapshot.cubes[i];
      if (!cube) continue;
      ctx.beginPath();
      ctx.arc(cube.x * scale, cube.y * scale, 2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Visible enemy brawlers (red dots; bush-culled enemies stay hidden).
    let self: SnapshotMessage['brawlers'][number] | undefined;
    for (let i = 0; i < snapshot.brawlers.length; i++) {
      const b = snapshot.brawlers[i];
      if (!b) continue;
      if (b.slot === localSlot) {
        self = b;
        continue;
      }
      const bx = b.x * scale;
      const by = b.y * scale;
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(bx, by, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Local player dot with white ring and aim direction tick.
    if (self) {
      const sx = self.x * scale;
      const sy = self.y * scale;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(self.aimAngle) * 7, sy + Math.sin(self.aimAngle) * 7);
      ctx.stroke();

      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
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
    this.setHelpOpen(false);
    this.element.classList.add('hidden');
  }
}
