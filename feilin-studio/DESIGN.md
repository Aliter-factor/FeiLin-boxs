# 菲林放映室 · DESIGN.md

## 设计世界
**Feilin Picture House / 菲林放映室**：一间只在你电脑上营业的深夜胶片影院。
- 底色是熄灯后的放映厅：深紫黑 `#120F17 / #17131E / #1C1725 / #241D30`，不是纯黑，保留一点丝绒幕布的紫。
- 光只有两种：放映机打出的**放映金** `#FFB224`，和片尾字幕的**番茄红** `#E4572E`。
- 纸张是奶油色：`--paper #F3E9D6`，让长文本像印在节目单上，而不是发光的屏幕。
- 母题：胶片齿孔（侧栏右缘、Hero 底缘、播放器进度条）、放映机光束（Hero 右侧光锥、主题色卡片的 `accent-beam`）、时间码（等宽字体）。

## 字体
| 角色 | 字体 | 用途 |
| --- | --- | --- |
| 展示 | Smiley Sans（得意黑，SIL OFL 1.1） | 大标题、问候语、抽屉标题、Hero 数字 |
| 正文 | 系统中文字体栈（PingFang / HarmonyOS Sans / 微软雅黑） | 所有说明、按钮、列表 |
| 时间码 | JetBrains Mono 500（SIL OFL 1.1） | 播放时间、版本号、地址、快捷键提示 |

## 颜色令牌
```css
--bg:#120f17; --bg-2:#17131e; --panel:#1c1725; --panel-2:#241d30; --panel-3:#2d2439;
--line: rgba(243,233,214,.08); --line-2: rgba(243,233,214,.14); --line-3: rgba(243,233,214,.22);
--paper:#f3e9d6; --paper-2:#e6d9c2; --muted:#b9aec0; --dim:#877d96; --faint:#5f5770;
--tomato:#e4572e; --ok:#3fd4bc; --warn:#ffb224; --bad:#ff6b6b;
```
主题强调色由 `applyAccent()` 在运行时写入 `--accent / --accent-rgb / --accent-ink / --accent-soft / --accent-line`，共四套：

| id | 名称 | 色值 | 说明 |
| --- | --- | --- | --- |
| `amber` | 放映金 | `#FFB224` | 默认，放映机灯丝的颜色 |
| `tomato` | 胶片红 | `#FF5A43` | 片尾字幕的暖红 |
| `jade` | 夜场青 | `#3FD4BC` | 午夜场散场灯 |
| `lilac` | 紫幕 | `#B993FF` | 丝绒幕布的高光 |

旧版设置里遗留的任意十六进制色会被 `normalizeAccent()` 归一到 `amber`。

## 尺度与节奏
- 圆角：`--r-sm 8 / --r-md 12 / --r-lg 18 / --r-xl 24`；按钮与药丸用全圆角。
- 动效曲线：`--ease cubic-bezier(.22,1,.36,1)`；入场 200–420ms，抽屉 300ms 自右侧滑入。
- 密度：`html[data-density='comfortable'|'compact']` 调整 `--page-pad / --grid-min / --gap`。
- 无边框窗口：标题栏 48px（`--titlebar-h`），空白处 `-webkit-app-region: drag`，交互元素 `no-drag`；窗口控制按钮使用 `window.api.win`。

## 页面骨架
- **Shell**：左侧 236px 固定侧栏（品牌 → 导航 → 底部菲林 Dock → 同步/版本）＋右侧内容区（自定义标题栏 + 路由页面）。
- **顶栏**：前进/后退、全局搜索入口（`Ctrl K`）、窗口最小化/最大化/关闭。
- **Player**：独立全屏路由，无 Shell。层级 z-index：视频舞台 1 → 空/错/结束覆盖层 30 → 顶栏 44 → 控制台 45 → 抽屉 48 → 弹层 60。
- **胶片进度条**：`.filmbar` 常驻播放器底部，轨道高 32px、底距 20px，齿孔用 `::before/::after` 重复渐变绘制；播放头是一枚发光的小灯；菲林站在轨道上沿（`rig.setPos(x, H - 46)`），随播放头移动，缓冲/拖动/暂停/播完分别切换情绪。

## 角色：菲林 Feilin
- **配色**：奶油白毛 `#FBF3E4`、番茄红贝雷帽与围巾 `#E4572E`、深可可棕卷盘耳/眼圈 `#4A3428`、琥珀高光/播放三角 `#FFB224`、腮红 `#FFB7A8`。
- **比例**：2.2 头身 Q 版，圆润团子轮廓，短四肢，大尾巴。
- **识别锚点**：斜戴的番茄红贝雷帽（金色爪印徽章）、两枚胶片卷盘当猫耳、肚皮上的琥珀色播放三角、带齿孔的胶片带尾巴。
- **动画组**：`auto`（自动随状态）/ `run`（慢跑）/ `beat`（打拍子）/ `nap`（打瞌睡）/ `cheer`（举旗欢呼）/ `look`（东张西望）。
- **情绪**：`idle / look / run / paused / buffer / scrub / end`。
- **互动**：侧栏 Dock 里会看向鼠标、点击说话、被拖拽时抗议；进度条上的菲林可点击，会随机说一句台词并换动作。
- **减少动态**：`html[data-reduce-motion='true']` 下停掉角色循环动作与界面过渡。
- **原创声明**：形象、绑骨与全部帧动画均为本项目原创，无第三方动漫、游戏或品牌素材。

## 组件清单
- 按钮：`.btn`（`btn-primary / btn-soft / btn-ghost / btn-danger / btn-lg`）、`.icon-btn`、`.link-btn`、`.pt-pill`、`.pc-btn`、`.fchip`、`.ep-btn`。
- 表单：`input / select`、`.toggle`、`.segmented`、`.field`、`.vol-slider`、`.range`。
- 数据展示：`.pcard`（海报卡）、`.poster-grid`、`.result-list`、`.ep-grid`、`.info-list`、`.attempt-list`、`.keys-grid`。
- 反馈：`.toast`、`.spinner`、`.badge`、`.empty`、`.error-state`、`.boot-screen`、`.crash-screen`、`.kbd`。
- 浮层：`.palette`（命令面板）、`.player-drawer`、`.pop-menu`、`.filmbar-bubble`、`.ended-card`、`.confirm-pop`。

## 无障碍与工艺底线
- 所有交互元素为真实 `<button>` / `<input>` / `<select>`，带 `aria-label` 或可见文字；焦点样式可见。
- 正文对比度 ≥ 4.5:1（`--paper` on `--bg` 约 13:1，`--muted` 约 7:1）。
- 支持 `prefers-reduced-motion` 与设置内「减少动态效果」双开关。
- 空状态、错误状态、加载状态都有专门设计，不出现「白屏 + 英文报错」；底层网络错误（fetch failed 等）由 `errorText()` 翻译为中文并保留原文。
- 窗口最小 1100×700；≤900px 时抽屉变为 88vw 并隐藏次要文字。