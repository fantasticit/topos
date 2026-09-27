# 桌宠透明视频引擎规范

## 设计基线

![透明视频桌宠引擎初稿](../../assets/ux-01-transparent-video-engine.png)

- 屏幕：V1「透明视频桌宠引擎」
- 版本：v1
- 日期：2026-09-26
- 状态：初稿
- 可编辑设计源：`../../assets/ux-01-transparent-video-engine.py`
- 参考实现：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)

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
MUST 在 180ms 内切换为唯一前台，并立即暂停旧槽、移除旧槽结束回调。只有当前 generation 的
前台 `ended` 可以完成动作。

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
