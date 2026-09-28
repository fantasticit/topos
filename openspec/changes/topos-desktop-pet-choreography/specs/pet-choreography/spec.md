# 桌宠编排规范

## 设计基线

![桌宠编排 v2](../../assets/ux-02-pet-choreography-v2-light.png)

- 屏幕：S1「桌宠编排」 · 版本 v2 · 日期 2026-09-27 · 状态：初稿（实机验收后修订）
- 可编辑设计源：`../../assets/ux-02-pet-choreography-v2.py`（亮暗两版）
- 被替代：v1（`../../assets/ux-01-pet-choreography-*.png`）中的同族交叉淡入、真实位移漫游、悬停不改变片段、
  独立窗口甩抛、连续点击轮换回应。修订原因见 `design.md`「S1 v2」。
- 参考实现：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)
- 替代：`topos-desktop-pet-plugin` 的 `pet-independent-clips` 中「自动动作稀疏」一条

## Requirement: 片段始终在播，播完才选下一段

没有任务状态时，系统 MUST 持续播放片段；片段播完时 MUST 按权重（待机 40、跑步 25、小动作 35）选下一段。
系统 MUST NOT 在播放中途切换片段，除非用户点击、抚摸或拖拽，或任务状态改变。

### Scenario: 待机播完

- **WHEN** 待机片段播到最后一帧
- **THEN** 下一段按权重选出并立即开始，中间不出现冻结帧

## Requirement: 只播真实关键帧，片段之间硬切

所有片段 MUST 取 8×11 图集中的真实关键帧，MUST NOT 使用插值条带。非循环动作 MUST 正放再倒放、回到起始站姿；
跑步与跳跃 MUST 只正放。片段之间 MUST 硬切，任何时刻 MUST 只画一个角色。新片段纹理未就绪时 MUST 保持旧片段继续播放。

### Scenario: 挥手

- **WHEN** 播放挥手
- **THEN** 依次显示关键帧 0、1、2、3、2、1、0，每帧只有一个完整角色轮廓

## Requirement: 跑步是原地动画

跑步 MUST 在原地播放 3–5 个完整步态周期，MUST NOT 移动桌宠；播完 MUST 回到待机或当时的任务状态。

## Requirement: 按人物部位回应点击与抚摸

系统 MUST 按指针在桌宠盒内的位置划分部位：头部（上 1/3）、腿脚（下 30%）、左右两侧、其余为身体。

- 点击（按下后移动不超过 5px 即松开）：头部 MUST 播放害羞；腿脚 MUST 跳起；身体 MUST 从挥手、跳跃、查看中随机
  抽一段并避开上一次；左右两侧 MUST 原地往那边跑。身体与头部的点击 MUST 伴随 220ms 的贴地挤压回弹。
- 抚摸（不按键在同一部位累计划动 80px）：头部害羞、身体挥手、腿脚跳起；两侧按身体处理。累计不足 80px MUST NOT 触发；
  回应播放期间 MUST NOT 被抚摸打断。

### Scenario: 路过不算抚摸

- **WHEN** 指针只在头部划过 40px
- **THEN** 片段不变

## Requirement: 拖拽

移动超过 5px MUST 进入拖拽。

- 输入框旁：位置以过阻尼弹簧追随指针，MUST 夹在可活动范围内（纵向最低回到锚点，不压住输入区）。松手时按最近
  150ms 轨迹估速：低于 500px/s 或停顿超过 150ms MUST 原地放下；否则 MUST 按重力抛出、撞边反弹、落地挤压。
- 独立窗口：窗口 MUST 1:1 跟随原生全局光标，松手 MUST 原地放下，MUST NOT 甩抛；为能拖到另一块屏，MUST NOT 夹取。

## Requirement: 跳跃素材不离地的宠物使用程序化跳跃

审计判定为假跳（跳跃行脚底不离地、人物被放大）的内置宠物，「跳」MUST 改为程序化跳跃：当前画面整体做一次抛物线起落，
起跳前与落地后各压一下；拖拽拎起 MUST 停在待机姿势。审计判定的镜头推近帧 MUST 从播放序列剔除。修正表 MUST 只作用于
内置宠物。

## Requirement: 任务状态接管动作链

running、queued、needs-input MUST 分别循环播放 working、waiting、review 片段，期间不跑动作链；error MUST 播放一次 failed
后回动作链；从 running 或 queued 回到 idle MUST 播放一次挥手。互动结束后 MUST 恢复当时最新的状态片段。

## Requirement: 独立窗口只让身体可交互

独立窗口 MUST 只在光标位于身体区、或正在使用输入（按住、快捷栏打开）时接收鼠标，其余透明区域 MUST 穿透到下层应用。
右键 MUST 打开快捷栏，左键 MUST NOT 打开快捷栏。

## Requirement: 减少动态效果

`prefers-reduced-motion: reduce` 时 MUST 停在片段首帧，MUST NOT 甩抛、挤压或程序化跳跃；一次性回应 MUST 在首帧停留约
1.2 秒后回到当时的任务状态，MUST NOT 停在回应上不再响应任务状态。拖拽 MUST 仍可移动位置。

### Scenario: 点击后任务开始

- **WHEN** 减少动态效果下点击桌宠，随后任务进入 running
- **THEN** 画面切到 working 的首帧
