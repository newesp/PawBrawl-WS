# 0005. Per-Client Bush Visibility Culling and Reconnect Bot Takeover

伺服器在廣播狀態快照時，針對每位真人連線單獨進行 **Bush** 視野過濾（處於 **Bush** 中且未射擊、未受擊、未進入敵方近距偵測半徑的 **Brawler** 不寫入該收件者的封包），並對對戰中斷線的玩家提供 10 秒重連寬限期，逾時則自動由 **Bot** 接管；若房內已無真人玩家（含 **Spectator**），則立即終止並回收 **Room**。此設計兼顧反作弊、對戰完整性與免費實例的資源上限。

## Considered Options

- **全房共用單一份快照緩衝區（前端自行隱藏草叢內敵人）**: 伺服器序列化的 CPU 開銷最低，但只要在瀏覽器 DevTools 攔截 WebSocket 封包即可直接透視草叢位置，無法展現真正的 Server-Authoritative 視野控管。
- **斷線立即踢出並原地消滅 Brawler**: 實作簡單，但手機網路閃斷或頁面誤觸重新整理即立刻判敗，體驗脆弱且易破壞亂鬥節奏。

## Consequences

- 單房最多僅 6 名真人玩家，個別過濾與重用預配置寫入緩衝區的 CPU 開銷極低，同時減少隱身狀態下的封包傳輸位元組。
- 前端需透過 `sessionStorage` 保存 `roomCode` 與 `playerToken`，在 10 秒內重連時向伺服器驗證並無縫接回控制權。
