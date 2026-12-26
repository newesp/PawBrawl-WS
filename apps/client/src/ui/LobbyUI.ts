import { BRAWLER_CONFIGS, type BrawlerId, getBrawlerConfig } from '@pawbrawl/core';
import {
  AmmoReloadMode,
  type AmmoReloadModeValue,
  DEFAULT_MOVE_SPEED_MODE,
  MAX_AMMO,
  MoveSpeedMode,
  type MoveSpeedModeValue,
  RoomPhase,
  type RoomStateMessage,
  getMoveSpeedMultiplier,
} from '@pawbrawl/protocol';

export interface LobbyCallbacks {
  onSelectBrawler(id: BrawlerId): void;
  onQuickPlay(
    nickname: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): void;
  onCreatePrivateRoom(
    nickname: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): void;
  onJoinPrivateRoom(roomCode: string, nickname: string): void;
  onOfflinePractice(
    nickname: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): void;
  onSetRoomSettings(ammoReloadMode: AmmoReloadModeValue, moveSpeedMode: MoveSpeedModeValue): void;
  onStartPrivateMatch(): void;
  onLeaveWaitingRoom(): void;
  onToggleFullscreen(): void;
}

const NICKNAME_KEY = 'pawbrawl.nickname';
const AMMO_MODE_KEY = 'pawbrawl.ammoMode';
const MOVE_SPEED_KEY = 'pawbrawl.moveSpeedMode';

const MOVE_SPEED_MODES: readonly MoveSpeedModeValue[] = [
  MoveSpeedMode.SLOW,
  MoveSpeedMode.MEDIUM,
  MoveSpeedMode.FAST,
];

function parseStoredMoveSpeedMode(raw: string | null): MoveSpeedModeValue {
  if (raw === String(MoveSpeedMode.SLOW)) return MoveSpeedMode.SLOW;
  if (raw === String(MoveSpeedMode.MEDIUM)) return MoveSpeedMode.MEDIUM;
  if (raw === String(MoveSpeedMode.FAST)) return MoveSpeedMode.FAST;
  return DEFAULT_MOVE_SPEED_MODE;
}

function getAmmoModeLabel(mode: AmmoReloadModeValue): string {
  return mode === AmmoReloadMode.MAGAZINE ? '整匣換彈' : '逐格回復';
}

function getAmmoModeHint(mode: AmmoReloadModeValue): string {
  return mode === AmmoReloadMode.MAGAZINE
    ? `整匣：打空、停火 1.5s 或按 R 一次補滿 ${MAX_AMMO} 發`
    : '逐格：消耗後自動逐格回復';
}

function getMoveSpeedLabel(mode: MoveSpeedModeValue): string {
  if (mode === MoveSpeedMode.SLOW) return '慢';
  if (mode === MoveSpeedMode.FAST) return '快';
  return '中';
}

function getMoveSpeedHint(mode: MoveSpeedModeValue): string {
  const mult = getMoveSpeedMultiplier(mode).toFixed(1);
  const label = getMoveSpeedLabel(mode);
  const suffix = mode === DEFAULT_MOVE_SPEED_MODE ? '（預設）' : '';
  return `${label}：Brawler 移動速度 ${mult}x${suffix}`;
}

export class LobbyUI {
  readonly element: HTMLDivElement;

  private readonly callbacks: LobbyCallbacks;
  private readonly serverPill: HTMLDivElement;
  private readonly serverText: HTMLSpanElement;
  private readonly fsBtn: HTMLButtonElement | null;
  private readonly mainGrid: HTMLDivElement;
  private readonly waitingCard: HTMLDivElement;
  private readonly cards: HTMLButtonElement[] = [];
  private readonly kitBox: HTMLDivElement;
  private readonly nicknameInput: HTMLInputElement;
  private readonly roomCodeInput: HTMLInputElement;
  private readonly errorBox: HTMLDivElement;
  private readonly quickPlayBtn: HTMLButtonElement;
  private readonly createRoomBtn: HTMLButtonElement;
  private readonly joinRoomBtn: HTMLButtonElement;
  private readonly ammoModePerSlotBtn: HTMLButtonElement;
  private readonly ammoModeMagazineBtn: HTMLButtonElement;
  private readonly ammoModeHint: HTMLDivElement;
  private readonly speedModeBtns = new Map<MoveSpeedModeValue, HTMLButtonElement>();
  private readonly speedModeHint: HTMLDivElement;

  private selectedBrawler: BrawlerId = 0;
  private selectedAmmoReloadMode: AmmoReloadModeValue;
  private selectedMoveSpeedMode: MoveSpeedModeValue;

  constructor(
    callbacks: LobbyCallbacks,
    initialRoomCode = '',
    fullscreenSupported = false,
    initialFullscreen = false,
  ) {
    this.callbacks = callbacks;
    this.selectedAmmoReloadMode =
      localStorage.getItem(AMMO_MODE_KEY) === String(AmmoReloadMode.MAGAZINE)
        ? AmmoReloadMode.MAGAZINE
        : AmmoReloadMode.PER_SLOT;
    this.selectedMoveSpeedMode = parseStoredMoveSpeedMode(localStorage.getItem(MOVE_SPEED_KEY));
    this.element = document.createElement('div');
    this.element.className = 'lobby-overlay';

    // Header
    const header = document.createElement('header');
    header.className = 'lobby-header';
    const title = document.createElement('h1');
    title.className = 'brand-title';
    title.innerHTML = 'PawBrawl<span>-WS</span>';

    const headerActions = document.createElement('div');
    headerActions.className = 'lobby-header-actions';

    this.serverPill = document.createElement('div');
    this.serverPill.className = 'server-pill';
    const dot = document.createElement('span');
    dot.className = 'dot';
    this.serverText = document.createElement('span');
    this.serverText.textContent = '伺服器連線檢測中...';
    this.serverPill.append(dot, this.serverText);
    headerActions.append(this.serverPill);

    if (fullscreenSupported) {
      this.fsBtn = document.createElement('button');
      this.fsBtn.type = 'button';
      this.fsBtn.className = `lobby-fs-btn ${initialFullscreen ? 'is-active' : ''}`;
      this.fsBtn.textContent = initialFullscreen ? '⛶ 退出全螢幕' : '⛶ 全螢幕';
      this.fsBtn.addEventListener('click', () => {
        this.callbacks.onToggleFullscreen();
      });
      headerActions.append(this.fsBtn);
    } else {
      this.fsBtn = null;
    }

    header.append(title, headerActions);

    // Main lobby grid
    this.mainGrid = document.createElement('div');
    this.mainGrid.className = 'lobby-main';

    const grid = document.createElement('div');
    grid.className = 'brawler-grid';

    for (const cfg of BRAWLER_CONFIGS) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'brawler-card';
      card.style.setProperty('--brawler-color', cfg.primaryHex);
      card.innerHTML = `
        <div class="brawler-portrait" style="--portrait-idx: ${cfg.id};"></div>
        <div class="brawler-name">${cfg.displayName}</div>
        <div class="brawler-role">${cfg.roleLabel}</div>
        <div class="stat-rows">
          <div class="stat-row"><span class="stat-label">火力</span><div class="stat-bar"><div class="stat-fill" style="width:${cfg.statBars.offense * 20}%"></div></div></div>
          <div class="stat-row"><span class="stat-label">生命</span><div class="stat-bar"><div class="stat-fill" style="width:${cfg.statBars.health * 20}%"></div></div></div>
          <div class="stat-row"><span class="stat-label">機動</span><div class="stat-bar"><div class="stat-fill" style="width:${cfg.statBars.mobility * 20}%"></div></div></div>
        </div>
      `;
      card.addEventListener('click', () => {
        this.setSelectedBrawler(cfg.id);
        this.callbacks.onSelectBrawler(cfg.id);
      });
      this.cards.push(card);
      grid.appendChild(card);
    }

    // Right control panel
    const panel = document.createElement('aside');
    panel.className = 'control-panel';

    this.kitBox = document.createElement('div');
    this.kitBox.className = 'selected-kit';

    const nickLabel = document.createElement('label');
    nickLabel.className = 'field-label';
    nickLabel.textContent = '玩家暱稱';
    this.nicknameInput = document.createElement('input');
    this.nicknameInput.className = 'text-input';
    this.nicknameInput.maxLength = 16;
    this.nicknameInput.placeholder = '輸入暱稱';
    this.nicknameInput.value = localStorage.getItem(NICKNAME_KEY) || 'Leo';
    this.nicknameInput.addEventListener('change', () => {
      localStorage.setItem(NICKNAME_KEY, this.getNickname());
    });

    const ammoModeBox = document.createElement('div');
    ammoModeBox.className = 'setting-mode-box';
    const ammoModeLabel = document.createElement('div');
    ammoModeLabel.className = 'field-label';
    ammoModeLabel.textContent = '彈藥模式';
    const ammoSegmented = document.createElement('div');
    ammoSegmented.className = 'segmented-control';
    this.ammoModePerSlotBtn = document.createElement('button');
    this.ammoModePerSlotBtn.type = 'button';
    this.ammoModePerSlotBtn.className = 'segmented-btn';
    this.ammoModePerSlotBtn.textContent = getAmmoModeLabel(AmmoReloadMode.PER_SLOT);
    this.ammoModePerSlotBtn.addEventListener('click', () => {
      this.setSelectedAmmoReloadMode(AmmoReloadMode.PER_SLOT);
    });
    this.ammoModeMagazineBtn = document.createElement('button');
    this.ammoModeMagazineBtn.type = 'button';
    this.ammoModeMagazineBtn.className = 'segmented-btn';
    this.ammoModeMagazineBtn.textContent = getAmmoModeLabel(AmmoReloadMode.MAGAZINE);
    this.ammoModeMagazineBtn.addEventListener('click', () => {
      this.setSelectedAmmoReloadMode(AmmoReloadMode.MAGAZINE);
    });
    ammoSegmented.append(this.ammoModePerSlotBtn, this.ammoModeMagazineBtn);
    this.ammoModeHint = document.createElement('div');
    this.ammoModeHint.className = 'setting-mode-hint';
    ammoModeBox.append(ammoModeLabel, ammoSegmented, this.ammoModeHint);

    const speedModeBox = document.createElement('div');
    speedModeBox.className = 'setting-mode-box';
    const speedModeLabel = document.createElement('div');
    speedModeLabel.className = 'field-label';
    speedModeLabel.textContent = '速度';
    const speedSegmented = document.createElement('div');
    speedSegmented.className = 'segmented-control is-three-cols';
    for (const mode of MOVE_SPEED_MODES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'segmented-btn';
      btn.textContent = getMoveSpeedLabel(mode);
      btn.addEventListener('click', () => {
        this.setSelectedMoveSpeedMode(mode);
      });
      this.speedModeBtns.set(mode, btn);
      speedSegmented.appendChild(btn);
    }
    this.speedModeHint = document.createElement('div');
    this.speedModeHint.className = 'setting-mode-hint';
    speedModeBox.append(speedModeLabel, speedSegmented, this.speedModeHint);

    this.quickPlayBtn = document.createElement('button');
    this.quickPlayBtn.type = 'button';
    this.quickPlayBtn.className = 'btn-primary';
    this.quickPlayBtn.textContent = '⚡ 快速對戰 (Online)';
    this.quickPlayBtn.addEventListener('click', () => {
      this.persistNickname();
      this.callbacks.onQuickPlay(
        this.getNickname(),
        this.selectedAmmoReloadMode,
        this.selectedMoveSpeedMode,
      );
    });

    this.createRoomBtn = document.createElement('button');
    this.createRoomBtn.type = 'button';
    this.createRoomBtn.className = 'btn-secondary';
    this.createRoomBtn.textContent = '🏠 建立私人房間';
    this.createRoomBtn.addEventListener('click', () => {
      this.persistNickname();
      this.callbacks.onCreatePrivateRoom(
        this.getNickname(),
        this.selectedAmmoReloadMode,
        this.selectedMoveSpeedMode,
      );
    });

    const roomRow = document.createElement('div');
    roomRow.className = 'room-row';
    this.roomCodeInput = document.createElement('input');
    this.roomCodeInput.className = 'text-input';
    this.roomCodeInput.maxLength = 4;
    this.roomCodeInput.placeholder = '4碼房號';
    this.roomCodeInput.value = initialRoomCode.toUpperCase();

    this.joinRoomBtn = document.createElement('button');
    this.joinRoomBtn.type = 'button';
    this.joinRoomBtn.className = 'btn-outline';
    this.joinRoomBtn.textContent = '加入';
    this.joinRoomBtn.addEventListener('click', () => {
      const code = this.roomCodeInput.value.trim().toUpperCase();
      if (code.length !== 4) {
        this.showError('請輸入 4 碼房號');
        return;
      }
      this.persistNickname();
      this.callbacks.onJoinPrivateRoom(code, this.getNickname());
    });
    roomRow.append(this.roomCodeInput, this.joinRoomBtn);

    const offlineBtn = document.createElement('button');
    offlineBtn.type = 'button';
    offlineBtn.className = 'btn-outline';
    offlineBtn.textContent = '🤖 離線練習 (Instant Bot)';
    offlineBtn.addEventListener('click', () => {
      this.persistNickname();
      this.callbacks.onOfflinePractice(
        this.getNickname(),
        this.selectedAmmoReloadMode,
        this.selectedMoveSpeedMode,
      );
    });

    this.errorBox = document.createElement('div');
    this.errorBox.className = 'lobby-error hidden';

    panel.append(
      this.kitBox,
      nickLabel,
      this.nicknameInput,
      ammoModeBox,
      speedModeBox,
      this.quickPlayBtn,
      this.createRoomBtn,
      roomRow,
      offlineBtn,
      this.errorBox,
    );

    this.mainGrid.append(grid, panel);

    // Waiting Room Card
    this.waitingCard = document.createElement('div');
    this.waitingCard.className = 'waiting-room-card hidden';

    this.element.append(header, this.mainGrid, this.waitingCard);
    this.setSelectedBrawler(0);
    this.syncAmmoModeButtons();
    this.syncMoveSpeedButtons();
  }

  getSelectedBrawler(): BrawlerId {
    return this.selectedBrawler;
  }

  getSelectedAmmoReloadMode(): AmmoReloadModeValue {
    return this.selectedAmmoReloadMode;
  }

  getSelectedMoveSpeedMode(): MoveSpeedModeValue {
    return this.selectedMoveSpeedMode;
  }

  private setSelectedAmmoReloadMode(mode: AmmoReloadModeValue): void {
    this.selectedAmmoReloadMode = mode;
    localStorage.setItem(AMMO_MODE_KEY, String(mode));
    this.syncAmmoModeButtons();
  }

  private setSelectedMoveSpeedMode(mode: MoveSpeedModeValue): void {
    this.selectedMoveSpeedMode = mode;
    localStorage.setItem(MOVE_SPEED_KEY, String(mode));
    this.syncMoveSpeedButtons();
  }

  private syncAmmoModeButtons(): void {
    this.ammoModePerSlotBtn.classList.toggle(
      'is-active',
      this.selectedAmmoReloadMode === AmmoReloadMode.PER_SLOT,
    );
    this.ammoModeMagazineBtn.classList.toggle(
      'is-active',
      this.selectedAmmoReloadMode === AmmoReloadMode.MAGAZINE,
    );
    this.ammoModeHint.textContent = getAmmoModeHint(this.selectedAmmoReloadMode);
  }

  private syncMoveSpeedButtons(): void {
    for (const [mode, btn] of this.speedModeBtns.entries()) {
      btn.classList.toggle('is-active', mode === this.selectedMoveSpeedMode);
    }
    this.speedModeHint.textContent = getMoveSpeedHint(this.selectedMoveSpeedMode);
  }

  setSelectedBrawler(id: BrawlerId): void {
    this.selectedBrawler = id;
    this.cards.forEach((c, idx) => {
      c.classList.toggle('is-selected', idx === id);
    });
    const cfg = getBrawlerConfig(id);
    this.kitBox.style.setProperty('--brawler-color', cfg.primaryHex);
    this.kitBox.innerHTML = `
      <div><strong>${cfg.displayName}</strong>｜HP ${cfg.maxHp}</div>
      <div>普攻：${cfg.attackSummary}</div>
      <div>必殺：${cfg.superSummary}</div>
    `;
  }

  setFullscreenState(active: boolean): void {
    if (!this.fsBtn) return;
    this.fsBtn.classList.toggle('is-active', active);
    this.fsBtn.textContent = active ? '⛶ 退出全螢幕' : '⛶ 全螢幕';
  }

  setServerStatus(status: 'online' | 'offline' | 'checking', detail = ''): void {
    this.serverPill.classList.remove('is-online', 'is-offline');
    if (status === 'online') {
      this.serverPill.classList.add('is-online');
      this.serverText.textContent = detail || '伺服器在線';
      this.quickPlayBtn.disabled = false;
      this.createRoomBtn.disabled = false;
      this.joinRoomBtn.disabled = false;
    } else if (status === 'offline') {
      this.serverPill.classList.add('is-offline');
      this.serverText.textContent = detail || '伺服器未就緒（可先離線練習）';
      this.quickPlayBtn.disabled = false;
      this.createRoomBtn.disabled = false;
      this.joinRoomBtn.disabled = false;
    } else {
      this.serverText.textContent = '伺服器連線檢測中...';
    }
  }

  showError(message: string): void {
    this.errorBox.textContent = message;
    this.errorBox.classList.remove('hidden');
  }

  clearError(): void {
    this.errorBox.textContent = '';
    this.errorBox.classList.add('hidden');
  }

  showWaitingRoom(state: RoomStateMessage, localSlot: number): void {
    this.mainGrid.classList.add('hidden');
    this.waitingCard.classList.remove('hidden');
    const isHost = state.hostSlot === localSlot;
    const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${state.roomCode}`;

    this.waitingCard.innerHTML = '';

    const banner = document.createElement('div');
    banner.className = 'room-code-banner';
    const left = document.createElement('div');
    left.innerHTML = `<div class="field-label">${state.isPrivate ? '私人房間代碼' : '快速對戰配對中'}</div><div class="code">${state.roomCode}</div>`;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-outline';
    copyBtn.textContent = '複製邀請連結';
    copyBtn.style.width = 'auto';
    copyBtn.addEventListener('click', () => {
      void navigator.clipboard?.writeText(inviteUrl);
      copyBtn.textContent = '已複製!';
      window.setTimeout(() => {
        copyBtn.textContent = '複製邀請連結';
      }, 1500);
    });
    banner.append(left, copyBtn);

    const canEditSettings = state.isPrivate && state.phase === RoomPhase.WAITING && isHost;

    const settingsRow = document.createElement('div');
    settingsRow.className = 'room-settings-row';
    const settingsLabel = document.createElement('span');
    settingsLabel.className = 'room-settings-label';
    settingsLabel.textContent = '彈藥模式';
    settingsRow.appendChild(settingsLabel);

    if (canEditSettings) {
      const seg = document.createElement('div');
      seg.className = 'segmented-control is-compact';
      const modes: readonly AmmoReloadModeValue[] = [
        AmmoReloadMode.PER_SLOT,
        AmmoReloadMode.MAGAZINE,
      ];
      for (const mode of modes) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `segmented-btn ${state.ammoReloadMode === mode ? 'is-active' : ''}`;
        btn.textContent = getAmmoModeLabel(mode);
        btn.addEventListener('click', () => {
          if (state.ammoReloadMode !== mode) {
            this.callbacks.onSetRoomSettings(mode, state.moveSpeedMode);
          }
        });
        seg.appendChild(btn);
      }
      settingsRow.appendChild(seg);
    } else {
      const modeBadge = document.createElement('span');
      modeBadge.className = 'badge';
      modeBadge.textContent = getAmmoModeLabel(state.ammoReloadMode);
      settingsRow.appendChild(modeBadge);
    }

    const speedRow = document.createElement('div');
    speedRow.className = 'room-settings-row';
    const speedLabel = document.createElement('span');
    speedLabel.className = 'room-settings-label';
    speedLabel.textContent = '速度';
    speedRow.appendChild(speedLabel);

    if (canEditSettings) {
      const seg = document.createElement('div');
      seg.className = 'segmented-control is-three-cols is-compact';
      for (const mode of MOVE_SPEED_MODES) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `segmented-btn ${state.moveSpeedMode === mode ? 'is-active' : ''}`;
        btn.textContent = getMoveSpeedLabel(mode);
        btn.addEventListener('click', () => {
          if (state.moveSpeedMode !== mode) {
            this.callbacks.onSetRoomSettings(state.ammoReloadMode, mode);
          }
        });
        seg.appendChild(btn);
      }
      speedRow.appendChild(seg);
    } else {
      const speedBadge = document.createElement('span');
      speedBadge.className = 'badge';
      speedBadge.textContent = `${getMoveSpeedLabel(state.moveSpeedMode)} ${getMoveSpeedMultiplier(state.moveSpeedMode).toFixed(1)}x`;
      speedRow.appendChild(speedBadge);
    }

    const statusLine = document.createElement('div');
    statusLine.className = 'field-label';
    statusLine.textContent =
      state.countdownSec > 0
        ? `倒數 ${state.countdownSec} 秒後自動開戰（未滿 6 人將補齊 Bot）`
        : isHost
          ? '你是房主 (Host)，可隨時開始對戰（未滿 6 人將補齊 Bot）'
          : '等待房主 (Host) 開始對戰...';

    const list = document.createElement('ul');
    list.className = 'member-list';
    for (const m of state.members) {
      const cfg = getBrawlerConfig(m.brawlerId);
      const li = document.createElement('li');
      const nameSpan = document.createElement('span');
      nameSpan.textContent = `${m.nickname} (${cfg.displayName})`;
      if (m.slot === localSlot) {
        const you = document.createElement('span');
        you.className = 'badge';
        you.textContent = '你';
        nameSpan.appendChild(you);
      }
      if (m.isHost) {
        const host = document.createElement('span');
        host.className = 'badge';
        host.textContent = 'HOST';
        nameSpan.appendChild(host);
      }
      if (m.isBot) {
        const bot = document.createElement('span');
        bot.className = 'badge is-bot';
        bot.textContent = 'BOT';
        nameSpan.appendChild(bot);
      }
      li.appendChild(nameSpan);
      list.appendChild(li);
    }

    const actions = document.createElement('div');
    actions.className = 'result-actions';
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'btn-outline';
    leaveBtn.textContent = '離開房間';
    leaveBtn.addEventListener('click', () => {
      this.callbacks.onLeaveWaitingRoom();
    });

    const startBtn = document.createElement('button');
    startBtn.type = 'button';
    startBtn.className = 'btn-primary';
    startBtn.textContent = '立即開始對戰';
    startBtn.disabled = !isHost;
    startBtn.addEventListener('click', () => {
      this.callbacks.onStartPrivateMatch();
    });
    actions.append(leaveBtn, startBtn);

    this.waitingCard.append(banner, settingsRow, speedRow, statusLine, list, actions);
  }

  showMainLobby(): void {
    this.waitingCard.classList.add('hidden');
    this.mainGrid.classList.remove('hidden');
  }

  show(): void {
    this.element.classList.remove('hidden');
  }

  hide(): void {
    this.element.classList.add('hidden');
  }

  private getNickname(): string {
    return this.nicknameInput.value.trim() || 'Player';
  }

  private persistNickname(): void {
    localStorage.setItem(NICKNAME_KEY, this.getNickname());
  }
}
