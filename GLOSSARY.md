# PawBrawl

PawBrawl 是一款俯視角即時多人亂鬥小遊戲，玩家操作噴射動物鬥士在不斷縮小的競技場中競爭生存與積分。

## Language

### Core Entities

**Brawler**:
一位可操作的動物戰鬥角色（`Jet Bunny`、`Rocket Bear`、`Sparky Cat`、`Turbo Fox`、`Astro Frog`、`Dash Panda`），擁有專屬基礎屬性、自動裝填的 **Ammo** 與命中充能的 **Super**。
_Avoid_: Hero, Character, Racer, Unit

**Ammo**:
**Brawler** 發動普通攻擊時消耗的彈藥格數（上限 3 格），消耗後會隨時間自動逐格回復。
_Avoid_: Charge, Energy, Mana, Bullet Count

**Super**:
**Brawler** 的專屬必殺技，透過普通攻擊命中對手累積能量，蓄滿後可施放一次高影響力技能。
_Avoid_: Ultimate, Ult, Special, Skill

**Projectile**:
由 **Brawler** 的普通攻擊或 **Super** 發射並在 **Arena** 中移動或拋射的攻擊物體。
_Avoid_: Bullet, Shot, Missile

**Bot**:
由 AI 控制的參賽者，用來在人數不足、離線練習或真人玩家逾時斷線時操作一名 **Brawler**。
_Avoid_: NPC, AI, Mob, CPU

**Arena**:
**Match** 進行的封閉戰場空間，包含不可穿越的障礙物、可隱藏行蹤的 **Bush** 與可破壞的 **Power Crate**。
_Avoid_: Map, Stage, Level, World

**Bush**:
**Arena** 中可供 **Brawler** 隱藏行蹤的草叢區域，進入後對遠處對手不可見，但在發動攻擊、受到傷害或有對手近距離逼近時會暴露位置。
_Avoid_: Grass, Brush, Cover, Stealth Zone

**Power Crate**:
散佈在 **Arena** 上的可破壞箱子，生命值歸零時會掉落一個 **Power Cube**。
_Avoid_: Box, Chest, Loot Box

**Power Cube**:
由被破壞的 **Power Crate** 或遭淘汰的 **Brawler** 掉落的強化物，拾取後在該場 **Match** 內永久提升該 **Brawler** 的最大生命值與攻擊力。
_Avoid_: Gem, Orb, Buff, Energy

**Poison Cloud**:
從 **Arena** 外圍隨時間向中心收縮的危險區域，停留在其中的 **Brawler** 會持續受到傷害。
_Avoid_: Storm, Gas, Zone, Ring

### Session & Multiplayer

**Room**:
伺服器維護的對戰容器，分為公開配對與憑房號加入的私人房，負責承接玩家加入、配對等待與承載一場進行中的 **Match**。
_Avoid_: Lobby, Channel, Instance

**Host**:
私人 **Room** 中擁有手動啟動 **Match** 權限的真人玩家；當現任 **Host** 離開時會自動移交給最早加入的下一位真人玩家。
_Avoid_: Owner, Leader, Master, Admin

**Match**:
一場最多 6 名參賽者（真人玩家與 **Bot**）在 **Arena** 中進行的生存亂鬥，當場上僅剩一名存活的 **Brawler** 或倒數結束時結算勝負。
_Avoid_: Game, Round, Session

**Spectator**:
在 **Match** 中已被淘汰但選擇留在場內切換視角觀看其餘存活 **Brawler** 直到結算的真人玩家。
_Avoid_: Observer, Viewer, Ghost
