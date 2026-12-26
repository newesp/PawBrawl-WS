# 0001. PixiJS + Custom Game Core + Webpack 5 over Cocos Creator

我們採用 `TypeScript + PixiJS` 作為前端渲染層，在其上以物件導向架構自研遊戲底層元件（GameLoop、Object Pool、EventBus、QuadTree、Virtual Joystick），並使用 `Webpack 5 + SCSS` 建置，而不採用 Cocos Creator。此決定源自專案目標：除了展現 H5 遊戲引擎整合經驗，還必須能完整展示底層元件設計能力、Webpack/SCSS 加分項、嚴格的 Lint 與自動化單元測試，並在 GitHub Actions 與 Vercel 上實現無頭（headless）CI/CD。

## Considered Options

- **Cocos Creator (Web-Mobile export)**: 與 JD 偏好的引擎名稱最接近，但強依賴桌面 IDE 與專屬專案格式，難以在免費 CI 環境跑自動化測試與建置，也無法自然展示 Webpack 與 SCSS。
- **Phaser 3**: 內建物理、場景與物件池完整，但框架黑箱比例高，反而縮減了展示自研遊戲底層元件與資料結構演算法的空間。
- **Raw HTML5 Canvas 2D**: 零外部引擎依賴，但缺少實務 WebGL 渲染引擎使用經驗，且效能與精靈批處理需重複造輪子。

## Consequences

- 所有遊戲核心底層元件（狀態機、物件池、空間分割碰撞、事件匯流排、輸入控制）皆由專案自身維護並具備獨立單元測試。
- 前端部署流程與標準現代前端工具鏈（Webpack 5 + ESLint + Stylelint + Vercel）完全相容。
