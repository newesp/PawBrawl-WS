# 0003. Shared Deterministic Core Simulation for Server-Authoritative Online and Offline Fallback

我們以 `pnpm workspaces` Monorepo 拆分 `packages/protocol`、`packages/core`、`apps/client` 與 `apps/server`，將角色數值、地圖碰撞、彈道與對局規則全部封裝在無渲染依賴的 `packages/core`。線上對戰嚴格採 Server-Authoritative（由 Render 上的伺服器執行權威模擬並廣播狀態快照）；同時前端也可直接載入同一份 `packages/core` 執行本地 Offline Bot Mode，作為伺服器斷線、重啟或單人即時試玩的無縫降級方案。

## Considered Options

- **純線上伺服器模擬（無離線模式）**: 架構較單純，但即使搭配 UptimeRobot 維持喚醒，一旦遭遇免費實例重啟、網路延遲或單人只想離線測試，面試官仍會卡在連線畫面。
- **前後端各寫一套遊戲規則**: 容易產生碰撞判定與數值不一致，且無法展示模組化與跨端共用架構能力。

## Consequences

- `packages/core` 禁止依賴任何 DOM、PixiJS 或 Node 專屬 API，必須維持純 TypeScript 與固定時間步長（fixed timestep），這也讓核心玩法測試變得極快且完全可重現。
- 前端套件體積會包含 `packages/core`，但因不含資產與外部大型依賴，體積開銷極小。
