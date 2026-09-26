# 桌宠 GPU 连续补间规范

## 设计基线

![GPU 连续补间：动作节奏不变，显示帧提升到刷新率](../../assets/ux-08-pet-display-interpolation.png)

- 屏幕：S8「GPU 连续补间」
- 版本：v2
- 日期：2026-09-26
- 状态：初稿
- 可编辑设计源：`../../assets/ux-08-pet-display-interpolation.py`

## Requirement: 全部内置宠物按刷新率合成显示帧

系统 MUST 为全部二十只内置宠物启用 GPU 连续补间。WebGL MUST 在每次动画刷新时按绝对经过
时间取得相邻两张 RIFE 帧及进度，并以预乘 alpha 合成显示帧；MUST NOT 改变动作总时长或通过
React state 驱动逐帧绘制。

### Scenario: 60Hz 下播放循环动作

- **WHEN** 已登记的内置宠物播放补帧条带
- **THEN** WebGL 在约 16.7ms 的刷新节奏下连续更新相邻帧混合进度
- **AND** 原关键帧抵达时间、动作循环周期与 S7 相同
- **AND** 循环末帧平滑衔接首帧

### Scenario: 一次性互动抵达末帧

- **WHEN** 一次性动作到达最后一个可播放帧
- **THEN** 渲染器不再向条带终点之外补间
- **AND** 末帧停留完整一拍后只通知一次完成

## Requirement: 性能升级不扩大纹理与包体预算

连续补间 MUST 复用当前动作的一条现有条带，不得新增多倍高清条带、整张高清图集解码或
额外常驻纹理。WebGL 不可用或补帧条带失败时 MUST 保持 S7 的 DOM/标准图集降级。
高清条带超过单行纹理预算时 MUST 使用行优先二维布局，并保持相同的绝对时间轴与补间语义。

## Requirement: 动作条带与当前主图集同源

每条动作条带 MUST 使用当前主图集的真实关键帧，MUST NOT 在活动状态切回旧角色设计。黑曜兔姬、
赛博魅魔、红狐特工、暗夜猫娘、都市魔女、麻衣学姐 MUST 使用新设计重建 row 0–8 条带。用户安装
的宠物与设置页预览仍不启用连续补间。生成阶段被重影门槛拒绝的关键帧边 MUST 保持硬切，WebGL
MUST NOT 在这些边重新引入连续混合。

## Requirement: 减少动态效果停止连续绘制

当 `prefers-reduced-motion: reduce` 生效时，系统 MUST 只绘制当前动作首帧，MUST NOT 持续请求
动画帧或执行相邻帧补间。
