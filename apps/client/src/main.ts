import './styles/main.scss';
import {
  type AmmoReloadModeValue,
  MessageType,
  type MoveSpeedModeValue,
  RoomPhase,
  type MatchRankingEntry,
} from '@pawbrawl/protocol';
import { getClientEndpoints } from './env.js';
import { AssetManager } from './engine/AssetManager.js';
import {
  enterFullscreen,
  isFullscreen,
  isFullscreenSupported,
  isTouchDevice,
  onFullscreenChange,
  toggleFullscreen,
} from './engine/fullscreen.js';
import { InputManager } from './engine/InputManager.js';
import { SynthAudioManager } from './engine/SynthAudioManager.js';
import { OfflineMatchSession } from './game/OfflineMatchSession.js';
import { OnlineMatchSession } from './game/OnlineMatchSession.js';
import { ApiClient } from './net/ApiClient.js';
import { GameSocketClient } from './net/GameSocketClient.js';
import { ArenaRenderer } from './render/ArenaRenderer.js';
import { HudUI } from './ui/HudUI.js';
import { LobbyUI } from './ui/LobbyUI.js';
import { ResultUI } from './ui/ResultUI.js';

async function bootstrap(): Promise<void> {
  const stageEl = document.getElementById('game-stage');
  const uiRoot = document.getElementById('ui-root');
  if (!stageEl || !uiRoot) {
    throw new Error('Missing #game-stage or #ui-root mount nodes.');
  }

  const endpoints = getClientEndpoints();
  const api = new ApiClient(endpoints.apiUrl);
  const assets = new AssetManager();
  const audio = new SynthAudioManager();
  const renderer = new ArenaRenderer(stageEl, assets);
  const input = new InputManager(stageEl);

  await Promise.all([renderer.init(), assets.load()]);

  const urlParams = new URLSearchParams(window.location.search);
  const initialRoomCode = (urlParams.get('room') ?? '').trim().toUpperCase();

  let socket: GameSocketClient | null = null;
  let localSlot = 0;
  let activeRoomCode = '';
  let lastMode: 'offline' | 'online' = 'offline';
  let offlineSession: OfflineMatchSession | null = null;
  let onlineSession: OnlineMatchSession | null = null;

  const stopActiveSessions = (): void => {
    offlineSession?.stop();
    offlineSession = null;
    onlineSession?.stop();
    onlineSession = null;
  };

  const resultUI = new ResultUI({
    onPlayAgain: () => {
      resultUI.hide();
      if (lastMode === 'offline') {
        startOffline(
          lobbyUI.getSelectedBrawler(),
          lastNickname,
          lobbyUI.getSelectedAmmoReloadMode(),
          lobbyUI.getSelectedMoveSpeedMode(),
        );
      } else {
        leaveOnlineAndReset();
        void joinQuickPlay(
          lastNickname,
          lobbyUI.getSelectedAmmoReloadMode(),
          lobbyUI.getSelectedMoveSpeedMode(),
        );
      }
    },
    onBackToLobby: () => {
      resultUI.hide();
      leaveOnlineAndReset();
      lobbyUI.showMainLobby();
      lobbyUI.show();
    },
  });

  let lastNickname = 'Leo';
  const fsSupported = isFullscreenSupported();
  const preferLandscape = isTouchDevice();

  const handleToggleFullscreen = (): void => {
    void toggleFullscreen(preferLandscape);
  };

  const hudUI = new HudUI(
    {
      onToggleMute: () => audio.toggleMute(),
      onToggleJoystick: () => {
        const next = !input.isJoysticksVisible;
        input.setJoysticksVisible(next);
        return next;
      },
      onToggleFullscreen: handleToggleFullscreen,
      onCycleSpectate: () => {
        offlineSession?.cycleSpectate();
        onlineSession?.cycleSpectate();
      },
      onLeaveMatch: () => {
        stopActiveSessions();
        leaveOnlineAndReset();
        resultUI.hide();
        lobbyUI.showMainLobby();
        lobbyUI.show();
      },
    },
    audio.isMuted,
    input.isJoysticksVisible,
    fsSupported,
    isFullscreen(),
  );

  const lobbyUI = new LobbyUI(
    {
      onSelectBrawler: (id) => {
        if (socket && socket.metrics.connected) {
          socket.send({ type: MessageType.SELECT_BRAWLER, brawlerId: id });
        }
      },
      onQuickPlay: (nickname, ammoReloadMode, moveSpeedMode) => {
        audio.unlock();
        lastNickname = nickname;
        void joinQuickPlay(nickname, ammoReloadMode, moveSpeedMode);
      },
      onCreatePrivateRoom: (nickname, ammoReloadMode, moveSpeedMode) => {
        audio.unlock();
        lastNickname = nickname;
        void createAndJoinPrivateRoom(nickname, ammoReloadMode, moveSpeedMode);
      },
      onJoinPrivateRoom: (roomCode, nickname) => {
        audio.unlock();
        lastNickname = nickname;
        connectAndJoinRoom(roomCode, nickname);
      },
      onOfflinePractice: (nickname, ammoReloadMode, moveSpeedMode) => {
        audio.unlock();
        lastNickname = nickname;
        startOffline(lobbyUI.getSelectedBrawler(), nickname, ammoReloadMode, moveSpeedMode);
      },
      onSetRoomSettings: (ammoReloadMode, moveSpeedMode) => {
        socket?.send({ type: MessageType.SET_ROOM_SETTINGS, ammoReloadMode, moveSpeedMode });
      },
      onStartPrivateMatch: () => {
        socket?.send({ type: MessageType.START_MATCH });
      },
      onLeaveWaitingRoom: () => {
        leaveOnlineAndReset();
        lobbyUI.showMainLobby();
      },
      onToggleFullscreen: handleToggleFullscreen,
    },
    initialRoomCode,
    fsSupported,
    isFullscreen(),
  );

  const rotateOverlay = document.createElement('div');
  rotateOverlay.className = 'rotate-overlay';
  const rotateCard = document.createElement('div');
  rotateCard.className = 'rotate-card';
  const rotateIcon = document.createElement('div');
  rotateIcon.className = 'rotate-icon';
  rotateIcon.textContent = '📱↻';
  const rotateTitle = document.createElement('h2');
  rotateTitle.className = 'rotate-title';
  rotateTitle.textContent = '建議切換橫屏遊玩';
  const rotateDesc = document.createElement('p');
  rotateDesc.className = 'rotate-desc';
  rotateDesc.textContent = '橫屏可獲得完整視野與最佳雙搖桿操作手感';
  const rotateActions = document.createElement('div');
  rotateActions.className = 'rotate-actions';
  if (fsSupported) {
    const enterLandscapeBtn = document.createElement('button');
    enterLandscapeBtn.type = 'button';
    enterLandscapeBtn.className = 'btn-primary';
    enterLandscapeBtn.textContent = '⛶ 進入全螢幕橫屏';
    enterLandscapeBtn.addEventListener('click', () => {
      void enterFullscreen(true);
    });
    rotateActions.appendChild(enterLandscapeBtn);
  }
  const dismissRotateBtn = document.createElement('button');
  dismissRotateBtn.type = 'button';
  dismissRotateBtn.className = 'btn-outline';
  dismissRotateBtn.textContent = '仍以直屏遊玩';
  dismissRotateBtn.addEventListener('click', () => {
    rotateOverlay.classList.add('is-dismissed');
  });
  rotateActions.appendChild(dismissRotateBtn);
  rotateCard.append(rotateIcon, rotateTitle, rotateDesc, rotateActions);
  rotateOverlay.appendChild(rotateCard);

  onFullscreenChange((active) => {
    hudUI.setFullscreenState(active);
    lobbyUI.setFullscreenState(active);
  });

  uiRoot.append(
    input.joystickLayer,
    hudUI.element,
    lobbyUI.element,
    resultUI.element,
    rotateOverlay,
  );

  function startOffline(
    brawlerId: ReturnType<LobbyUI['getSelectedBrawler']>,
    nickname: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): void {
    stopActiveSessions();
    leaveOnlineAndReset();
    lastMode = 'offline';
    lobbyUI.hide();
    resultUI.hide();
    offlineSession = new OfflineMatchSession(
      brawlerId,
      nickname,
      ammoReloadMode,
      moveSpeedMode,
      renderer,
      input,
      hudUI,
      audio,
      {
        onMatchEnd: (rankings: readonly MatchRankingEntry[], slot: number) => {
          stopActiveSessions();
          resultUI.show(rankings, slot);
        },
      },
    );
    offlineSession.start();
  }

  function leaveOnlineAndReset(): void {
    if (socket) {
      socket.send({ type: MessageType.LEAVE_ROOM });
      socket.disconnect();
      socket = null;
    }
    GameSocketClient.clearReconnectToken();
    activeRoomCode = '';
  }

  async function joinQuickPlay(
    nickname: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): Promise<void> {
    lobbyUI.clearError();
    try {
      const res = await api.matchmake(ammoReloadMode, moveSpeedMode);
      connectAndJoinRoom(res.roomCode, nickname);
    } catch {
      lobbyUI.showError('無法連線配對伺服器，可直接點擊「離線練習」開始遊玩');
    }
  }

  async function createAndJoinPrivateRoom(
    nickname: string,
    ammoReloadMode: AmmoReloadModeValue,
    moveSpeedMode: MoveSpeedModeValue,
  ): Promise<void> {
    lobbyUI.clearError();
    try {
      const res = await api.createPrivateRoom(ammoReloadMode, moveSpeedMode);
      connectAndJoinRoom(res.roomCode, nickname);
    } catch {
      lobbyUI.showError('無法建立私人房間，請確認伺服器狀態或先進行離線練習');
    }
  }

  function connectAndJoinRoom(roomCode: string, nickname: string): void {
    lobbyUI.clearError();
    stopActiveSessions();
    if (socket) {
      socket.disconnect();
    }

    activeRoomCode = roomCode.toUpperCase();
    const client = new GameSocketClient(endpoints.wsUrl);
    socket = client;

    client.events.on('open', () => {
      const savedToken = GameSocketClient.getSavedReconnectToken(activeRoomCode);
      client.send({
        type: MessageType.JOIN_ROOM,
        roomCode: activeRoomCode,
        nickname,
        brawlerId: lobbyUI.getSelectedBrawler(),
        playerToken: savedToken,
      });
    });

    client.events.on('message', (msg) => {
      if (msg.type === MessageType.WELCOME) {
        localSlot = msg.slot;
        activeRoomCode = msg.roomCode;
      } else if (msg.type === MessageType.ROOM_STATE) {
        if (msg.phase === RoomPhase.WAITING || msg.phase === RoomPhase.COUNTDOWN) {
          lobbyUI.show();
          lobbyUI.showWaitingRoom(msg, localSlot);
        } else if (msg.phase === RoomPhase.PLAYING && !onlineSession) {
          lastMode = 'online';
          lobbyUI.hide();
          resultUI.hide();
          onlineSession = new OnlineMatchSession(
            client,
            localSlot,
            lobbyUI.getSelectedBrawler(),
            msg.roomCode,
            msg.ammoReloadMode,
            msg.moveSpeedMode,
            renderer,
            input,
            hudUI,
            audio,
          );
          onlineSession.start();
        }
      } else if (msg.type === MessageType.MATCH_END) {
        onlineSession?.notifyMatchEnd(msg.rankings);
        stopActiveSessions();
        resultUI.show(msg.rankings, localSlot);
      } else if (msg.type === MessageType.ERROR) {
        if (onlineSession) {
          hudUI.showToast(msg.message, 3000);
        } else {
          lobbyUI.showError(msg.message);
        }
      }
    });

    client.events.on('status', (st) => {
      if (st.reconnecting) {
        hudUI.showToast('連線中斷，正在嘗試重連...');
      }
    });

    client.connect();
  }

  // Initial + periodic server health check (also warms up Render if asleep).
  const refreshHealth = async (): Promise<void> => {
    const res = await api.checkHealth();
    if (res.ok) {
      lobbyUI.setServerStatus('online', `在線 · ${res.rttMs} ms · ${res.data.activeRooms} 房`);
    } else {
      lobbyUI.setServerStatus('offline', '伺服器離線（可離線練習）');
    }
  };

  void refreshHealth();
  window.setInterval(() => {
    void refreshHealth();
  }, 15_000);
}

void bootstrap();
