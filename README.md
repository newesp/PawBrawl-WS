# PawBrawl-WS

俯視角即時多人亂鬥 H5 遊戲 Demo（Showdown Lite），採用 **TypeScript + PixiJS v8 + Webpack 5 + SCSS** 前端與 **Node.js + 原生 `ws` + 自訂二進位協定** 後端，並以 `pnpm workspaces` 共用核心模擬與封包 Codec。

## 系統架構

```mermaid
flowchart LR
  subgraph Client["apps/client (Vercel)"]
    UI["Lobby / HUD / Debug HUD (SCSS)"]
    Input["InputManager & Dual Virtual Joystick"]
    Render["PixiJS v8 Renderer (Texture Atlas + ObjectPool)"]
    Interp["SnapshotInterpolator (Prediction & Interpolation)"]
    Sock["GameSocketClient (Binary WS + RTT Ping)"]
  end

  subgraph Shared["Shared Packages"]
    Proto["packages/protocol (Binary Framing Codec)"]
    Core["packages/core (MatchSimulation, QuadTree, FSM, Strategies)"]
  end

  subgraph Server["apps/server (Render)"]
    HTTP["HTTP REST (/health, /api/matchmake, /api/rooms)"]
    WS["WebSocketServer (/ws + Rate Limiter)"]
    Room["Room (20 Hz Authoritative Tick + Bush Culling)"]
  end

  UI --> Input --> Interp --> Render
  Sock <-->|"Binary ArrayBuffer (9B Header + Payload)"| WS
  HTTP <--> UI
  Client --> Shared
  Server --> Shared
  WS --> Room
```

## JD 能力對照

| 需求                              | 實作亮點                                                                                                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **HTTP / WebSocket / 封包與解包** | 自訂 9-byte Big-Endian Header（Magic、Version、MsgType、Seq、PayloadLength、CRC-8）＋座標/角度量化壓縮，前後端共用 `@pawbrawl/protocol`，戰場內建 **NET Debug HUD** 即時檢視封包與 Hex。        |
| **遊戲引擎與底層元件**            | PixiJS v8（WebGL、單張 Texture Atlas）＋自研 `FixedTimestepLoop`、`ObjectPool<T>`、`QuadTree`、`RingBuffer<T>`、`TypedEventBus`、`StateMachine (FSM)`、`VirtualJoystick`、`SynthAudioManager`。 |
| **物件導向 / 資料結構 / 演算法**  | `BrawlerWeaponStrategy` 策略模式實作 6 名差異化 Brawler；`QuadTree` 加速寬階段碰撞；`RingBuffer` 處理快照插值與本地預測佇列；`StateMachine` 驅動 Bot AI。                                       |
| **前端工程與加分項**              | Webpack 5 打包（`ts-loader`、`postcss/autoprefixer`、`sass-loader`、`MiniCssExtractPlugin`）、模組化 SCSS Design Tokens、響應式雙端操作。                                                       |
| **程式碼品質與 CI/CD**            | TypeScript `strict` + `noUncheckedIndexedAccess`、ESLint Flat Config、Prettier、Stylelint、Husky/lint-staged、Vitest（單元＋WS 整合測試）、GitHub Actions、`vercel.json`、`render.yaml`。       |

## 自訂二進位封包格式 (`@pawbrawl/protocol`)

```text
Offset  Size  Type     Field          Description
0       2     Uint16   Magic          固定 0x5042 ('PB')
2       1     Uint8    Version        協定版本 (1)
3       1     Uint8    MsgType        訊息類型 (0x01~0x07 Client / 0x81~0x87 Server)
4       2     Uint16   Seq            封包序號
6       2     Uint16   PayloadLength  Payload 位元組長度 (<= 4096)
8       1     Uint8    Checksum       CRC-8 校驗碼（覆蓋 Header [0..7] + Payload）
9       N     bytes    Payload        緊湊二進位資料（座標 x10 Int16、角度 x1000 Int16）
```

## 效能與邊界設計

- **單張 Sprite Sheet Atlas**：`scripts/pack-atlas.mjs` 將 6 隻角色降採樣並打包為 `960×160` 透明 PNG（**44.2 KB**），大幅減少 Draw Calls。
- **熱迴圈低 GC**：投射物、粒子與傷害飄字全走 `ObjectPool`；伺服器重用 `BinaryWriter` 寫入緩衝區。
- **伺服器端草叢視野過濾**：每位連線個別序列化快照，隱藏在 **Bush** 且未暴露的敵方 **Brawler** 不寫入封包，防止透視並節省頻寬。
- **Private Room 邊界與容錯**：
  - `WAITING`/`COUNTDOWN` 階段 **Host** 離開 → 自動移交給最早加入的真人；無人立即回收。
  - `PLAYING` 階段斷線 → 保留 10 秒重連寬限期（`sessionStorage` token 接回）；逾時由 **Bot** 接管；全離線立即結束回收。
  - `MAX_ROOMS` 容量上限、每連線 `40 msg/s` 滑動視窗速率限制、5 分鐘閒置房間清理。
- **零等待降級**：伺服器未就緒時，大廳仍可一鍵啟動**離線練習模式**（共用同一套 `MatchSimulation`）。

## 本地開發與驗證

```bash
pnpm install
pnpm lint          # ESLint + Stylelint
pnpm typecheck     # 全 Monorepo 嚴格型別檢查
pnpm test          # Vitest 單元與 WebSocket 整合測試
pnpm build         # 打包 protocol / core / server / client

# 分別啟動後端與前端開發伺服器
pnpm dev:server    # http://localhost:3001 + ws://localhost:3001/ws
pnpm dev:client    # http://localhost:5173
```

## 部署指南（Vercel + Render）

1. **Render（後端 `apps/server`）**
   - 連線 GitHub Repo，Render 會讀取根目錄 [`render.yaml`](./render.yaml)。
   - 設定環境變數 `ALLOWED_ORIGINS` 為 Vercel 網域（例如 `https://pawbrawl-ws.vercel.app`）。
   - 健康檢查路徑：`/health`（回傳 `uptimeSec`、`activeRooms`、`connectedPlayers`、`protocolVersion`）。
2. **Vercel（前端 `apps/client`）**
   - 連線 GitHub Repo，Vercel 會讀取根目錄 [`vercel.json`](./vercel.json)。
   - 設定環境變數：
     - `PAWBRAWL_API_URL=https://<your-render-service>.onrender.com`
     - `PAWBRAWL_WS_URL=wss://<your-render-service>.onrender.com/ws`

## 架構決策紀錄

- 領域辭典：[GLOSSARY.md](./GLOSSARY.md)
- ADR 文件：[docs/adr/](./docs/adr/)
