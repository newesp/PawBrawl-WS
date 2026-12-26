# 0004. 20 Hz Server-Authoritative Tick with Client-Side Prediction and Entity Interpolation

伺服器以固定 20 Hz（50ms）步長執行權威物理模擬並廣播量化後的二進位狀態快照；前端則以 60 FPS 渲染，對本機玩家採用 Client-Side Prediction 搭配 Server Reconciliation（以 `inputSeq` 回溯重演），對遠端 **Brawler** 與 **Projectile** 採用 100ms 環形緩衝區（`RingBuffer`）做 Entity Interpolation。此架構在免費雲端實例的 CPU 與頻寬限制下，仍能同時確保反作弊權威性、零延遲的操作回饋，以及抵抗 TCP/WebSocket 抖動的流暢畫面。

## Considered Options

- **60 Hz 伺服器同步**: 延遲最低，但使 Render 免費實例的 CPU 與下行頻寬成本增為三倍，且單靠高頻率仍無法消除 WebSocket 底層 TCP 隊頭阻塞（Head-of-Line Blocking）造成的畫面抖動。
- **無本地預測（純等待伺服器回傳座標）**: 實作簡單，但在跨區延遲（50–150ms RTT）下移動手感會明顯黏滯，難以呈現合格的動作遊戲操作體驗。
- **Lockstep（幀同步）**: 頻寬極省，但只要任一玩家網路卡頓就會拖慢全場，且不適合隨時有人斷線、由 **Bot** 接管或觀戰的亂鬥場景。

## Consequences

- `packages/core` 的移動與碰撞步進函式必須支援被前端重演（reconciliation）與被伺服器權威執行，邏輯必須完全一致。
- 遠端實體呈現固定約 100ms 的視覺延遲，因此命中判定完全以伺服器權威狀態為準。
- 伺服器 `Room` 為每位真人玩家維護上限 4 筆的 FIFO `inputQueue`，每個 tick 取出 1 筆模擬並推進 `lastProcessedInputSeq`，避免同一個 50ms tick 內抵達的短按移動與開火被放開封包覆蓋；佇列滿載丟棄最舊項目時會保留其一次性動作旗標（`FIRE`、`SUPER`、`AUTO_AIM`），且 `MatchSimulation` 在步進結束後統一清除一次性旗標以防止延遲封包重複觸發。
- 前端 `InputManager` 在 `window` 監聽 `pointermove`、`blur` 與 `pointercancel`，並在失焦或切換分頁時清除按鍵集合與滑鼠狀態；瞄準角透過無副作用的 `sampleAim()` 在 `render()` 每幀重算，避免受限於 20 Hz 的 `fixedUpdate` 頻率或被 HUD 遮擋。
