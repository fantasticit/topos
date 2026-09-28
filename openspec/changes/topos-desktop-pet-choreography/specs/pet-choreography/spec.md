# 桌宠编排规范

## 设计基线

![桌宠编排](../../assets/ux-01-pet-choreography-light.png)

- 屏幕：S1「桌宠编排」 · 版本 v1 · 日期 2026-09-27 · 状态：初稿
- 可编辑设计源：`../../assets/ux-01-pet-choreography.py`
- 参考实现：[PC2005-cloud/dsh-pet](https://github.com/PC2005-cloud/dsh-pet)
- 替代：`topos-desktop-pet-plugin` 的 `pet-independent-clips` 中「自动动作稀疏」「MUST NOT 同时合成两个完整角色」两条

## Requirement: 片段始终在播，播完才选下一段

没有任务状态时，系统 MUST 持续播放片段；片段播完时 MUST 按权重（待机 55、漫游 20、小动作 25）选下一段。
系统 MUST NOT 在播放中途切换片段，除非用户点击或拖拽，或任务状态改变。悬停 MUST NOT 改变片段。

### Scenario: 待机播完

- **WHEN** 待机片段播到最后一帧
- **THEN** 下一段按权重选出并立即开始，中间不出现冻结帧

## Requirement: 衔接按姿态族决定是否淡入

同姿态族（正面站立）片段之间 MUST 交叉淡入 140ms；跨姿态族（正面、侧身、腾空之间）MUST 硬切，
不得同时合成两个不同姿态族的角色。新片段纹理未就绪时 MUST 保持旧片段继续播放，就绪后再切换。

### Scenario: 待机切到跑步

- **WHEN** 漫游开始
- **THEN** 画面从正面待机直接切到侧身跑步，没有两个角色叠在一起的帧

## Requirement: 漫游是真实位移

漫游 MUST 移动桌宠位置，并只在位移期间播放方向对应的跑步片段。目标越出可活动范围时 MUST 掉头；
两侧都放不下时 MUST 改播小动作。到达目标后 MUST 回到待机。

### Scenario: 右侧没有空间

- **WHEN** 桌宠朝右但右侧剩余空间不足最小漫游距离
- **THEN** 桌宠向左跑，播放向左跑片段

## Requirement: 点击给出挤压与回应

指针按下后移动不超过 5px 即松开 MUST 视为点击：MUST 播放 220ms 的贴地挤压回弹，并播放一段回应片段，
连续点击 MUST 轮换回应片段。

## Requirement: 拖拽跟手、甩抛有物理

移动超过 5px MUST 进入拖拽：播放拿起片段并停在顶点帧，位置以过阻尼弹簧追随指针。松手时 MUST 按最近
150ms 的轨迹估算初速；低于 500px/s 或松手前停顿超过 150ms MUST 原地放下；否则 MUST 按重力抛出、撞到
可活动范围边缘反弹、落地摩擦减速，落地瞬间按冲击速度挤压。飞行中按下 MUST 立即接住。

### Scenario: 快速甩出

- **WHEN** 用户快速向右上甩动后松手
- **THEN** 桌宠沿抛物线飞行，碰到右边缘反弹，落地时压扁一次后站定，再回到动作链

## Requirement: 任务状态接管动作链

running、queued、needs-input MUST 分别循环播放 working、waiting、review 片段，期间不漫游；error MUST 播放一次
failed 后回动作链；从 running 或 queued 回到 idle MUST 播放一次 wave。互动结束后 MUST 恢复当时最新的状态片段。

## Requirement: 独立窗口只让身体可交互

独立窗口 MUST 只在光标位于身体区、或渲染端正在使用输入（拖拽中、快捷栏打开）时接收鼠标，其余透明区域
MUST 穿透到下层应用。右键 MUST 打开快捷栏，左键 MUST NOT 打开快捷栏。漫游与抛掷 MUST NOT 让身体越出窗口
所在显示器的工作区。

## Requirement: 减少动态效果

`prefers-reduced-motion: reduce` 时 MUST 停在当前状态片段首帧，MUST NOT 漫游、抛掷、挤压或淡入；拖拽 MUST
仍可移动位置。
