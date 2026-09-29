# 桌宠透明视频引擎规范

## 设计基线

![透明视频桌宠引擎初稿](../../assets/ux-01-transparent-video-engine.png)

- 屏幕：「透明视频桌宠引擎」
- 稿次：第 1 稿
- 日期：2026-09-26
- 状态：初稿
- 可编辑设计源：`../../assets/ux-01-transparent-video-engine.py`
- 参考实现：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)

![Retina 动作时间线初稿](../../assets/ux-02-retina-motion-timeline.png)

- 屏幕：「Retina 动作时间线」
- 稿次：第 2 稿
- 日期：2026-09-27
- 状态：初稿
- 可编辑设计源：`../../assets/ux-02-retina-motion-timeline.py`

![完整慢动作时间线初稿](../../assets/ux-03-slow-complete-motion.png)

- 屏幕：「完整慢动作时间线」
- 稿次：第 3 稿
- 日期：2026-09-27
- 状态：初稿
- 可编辑设计源：`../../assets/ux-03-slow-complete-motion.py`

![高密度真实动作资产初稿](../../assets/ux-04-high-density-motion.png)

- 屏幕：「高密度真实动作资产」
- 稿次：第 4 稿
- 日期：2026-09-27
- 状态：初稿
- 可编辑设计源：`../../assets/ux-04-high-density-motion.py`

## Requirement: 正式动作使用透明视频媒体

系统 MUST 将每个动作作为独立透明视频媒体播放，不得以 React state、`setInterval` 或 WebGL
精灵采样推进正式动作帧。每只宠物 MUST 可登记 `idle`、`run-left`、`run-right`、`waving`、
`jumping`、`waiting`、`running`、`failed` 与 `review`。缺少动作媒体时 MUST 使用登记的海报帧
降级，不得静默恢复 RIFE 人体光流或旧精灵动作。

### Scenario: 动作正常播放

- **WHEN** 当前宠物具备目标动作视频
- **THEN** 浏览器媒体解码时钟推进该动作
- **AND** React 不会因视频的每一帧而重新渲染

## Requirement: 双视频槽预解码后切换

播放器 MUST 最多维护两个视频槽。目标槽达到 `loadeddata` 前 MUST 保持当前前台可见；就绪后
MUST 原子切换为唯一前台，并立即隐藏、暂停旧槽和移除旧槽结束回调，不得用透明度过渡让两个
人体同时可见。只有当前 generation 的前台 `ended` 可以完成动作。

### Scenario: 连续触发三个不同动作

- **WHEN** 第二个动作尚在加载时用户触发第三个动作
- **THEN** 第三个动作获得新的 generation 并覆盖第二个待加载动作
- **AND** 第二个动作的加载或结束事件都不会改变当前画面或恢复状态

## Requirement: 用户输入抢占并恢复最新任务阶段

左侧点击、中心点击、右侧点击、触摸、键盘与拖动方向 MUST 进入同一动作入口。新用户输入 MUST
立即废止旧动作；用户动作结束后 MUST 恢复结束时最新的任务阶段，而不是动作开始时的阶段快照。
拖动位置 MUST 直接更新 DOM 变换，不能因每个 `pointermove` 触发 React 渲染。

## Requirement: 空闲与隐藏时没有播放时钟

空闲阶段 MUST 保持海报帧或暂停后的首帧，不得自动建立随机动作链。页面隐藏、宠物关闭或减少
动态效果时 MUST 暂停两个视频槽；减少动态效果仍 MUST 通过海报帧和可访问状态表达任务变化与
输入反馈。

## Requirement: 正式素材使用独立姿态时间线与 Retina 画布

全部二十只内置宠物的九类动作 MUST 使用自身图集中的独立姿态，不得通过光流、帧融合、动作内
交叉淡化或角色叠层制造中间帧。视频与海报画布 MUST 为 384×416；具备高清图集时 MUST 优先从
高清源生成。播放器 MUST 以每秒 3 个独立姿势播放原生姿态时间线；需要回到起势的动作 MUST 使用
首尾不重复的往返序列，方向移动 MUST 保持原步态的正向时间顺序。Chromium 视频与纯 WebKit
图集降级 MUST 使用同一序列和节拍。

### Scenario: 挥手动作播放到片尾

- **WHEN** 四姿态挥手动作播放一次
- **THEN** 时间线按 `1→2→3→4→3→2→1` 回到起势
- **AND** 不会在片尾硬跳、叠出两个人体或产生半透明残影

### Scenario: Retina 屏幕显示内置宠物

- **WHEN** 桌宠以不超过 192×208 CSS 像素显示
- **THEN** 视频与海报提供 2× 像素画布
- **AND** 透明角落、人物边缘和动作槽切换仍保持透明

## Requirement: macOS 独立窗口保持原生透明

macOS 独立桌宠窗口 MUST 同时保持 `NSWindow`、WKWebView 和页面根层透明。运行时重新显示或缩放
窗口时 MUST 在 WKWebView 实例上通过 KVC 设置 `drawsBackground=false`，并清除窗口背景、
under-page 背景与原生投影。系统不得用页面黑色、白色或灰色底板掩盖原生透明失败。

### Scenario: 在亮色与暗色桌面显示独立桌宠

- **WHEN** 用户显示或缩放独立桌宠窗口
- **THEN** 角色透明区域直接显示桌面内容
- **AND** 角色、光效和工具栏之外不存在矩形窗口背景或投影

## Requirement: 内置宠物正式动作使用高密度独立姿势

全部二十只内置宠物的九类正式动作 MUST 使用互相隔离的动作纹理。方向移动 MUST 各包含至少
12 个真实独立姿势并以每秒 6 个姿势播放，完整方向步态 MUST 保持约 2 秒。其他七类动作 MUST
只使用各自动作行中的 4–8 个真实独立姿势并以每秒 3 个姿势播放。系统 MUST 禁止光流、整帧
融合、透明度叠帧、非刚性形变、跨动作取帧和重复帧冒充新姿势。

六只既有 Q 版宠物 MAY 保持 Q 版头身比。其余十四只具备 `hdSpritesheet` 的成熟系宠物 MUST
在全部动作姿势中保持成年、修长、高腰线的角色比例；双腿 MUST 保持长而纤细，不得出现短腿、
粗腿、幼态化或跨帧腿长与腿围突变。

### Scenario: 角色向右移动

- **WHEN** 用户点击宠物右侧或持续向右拖动
- **THEN** 系统按时间顺序播放至少 12 个独立向右步态姿势
- **AND** 相邻姿势包含连续落脚、腾空、换腿与重心过渡
- **AND** 不会出现腿部重叠膨胀、绿色残影或重复静帧

### Scenario: 成熟系角色播放方向步态

- **WHEN** 任一具备 `hdSpritesheet` 的成熟系宠物播放左右方向动作
- **THEN** 十二个姿势保持同一成年头身比、高腰线与修长腿型
- **AND** 不会因为屈膝、腾空或落脚而变成短腿、粗腿或幼态比例

### Scenario: 高密度素材不可用

- **WHEN** 正式动作纹理或视频加载失败，或用户开启减少动态效果
- **THEN** 系统使用既有 8×11 图集或首帧海报安全降级
- **AND** 不会临时生成插值帧或恢复无限自动循环
