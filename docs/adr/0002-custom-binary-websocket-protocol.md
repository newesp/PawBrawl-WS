# 0002. Custom Binary WebSocket Protocol (`ArrayBuffer` / `DataView`)

我們將 HTTP REST 用於大廳與伺服器狀態（`/health`、房間列表與配對），並將即時對戰通訊定義為運行於原生 WebSocket (`ws`) 之上的自訂二進位封包協定，前後端透過 `packages/protocol` 共用同一套 `ArrayBuffer` / `DataView` 編解碼器。每個封包皆含固定 Header（Magic、Version、MsgType、Seq、PayloadLength）與緊湊二進位 Payload，同時在前端內建可開關的 Network Debug HUD 呈現即時封包大小、頻率與解包資訊。

## Considered Options

- **JSON over WebSocket**: 開發與除錯最直覺，但欄位名稱重複傳輸頻寬浪費高，且無法具體展現二進位協定封包與解包能力。
- **Protocol Buffers (Protobuf)**: 業界常用且效能優秀，但引入額外 `.proto` 編譯與生成流程，對面試 Demo 而言不如手寫可讀、具完整邊界測試的二進位 Codec 來得透明直接。

## Consequences

- 封包格式變更必須同步更新 `packages/protocol` 的版本號與單元測試，確保前後端編解碼零漂移。
- 必須明確處理位元組序（endianness）、長度驗證與異常封包防禦，防止畸形二進位資料造成伺服器崩潰。
