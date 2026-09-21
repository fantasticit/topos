# 桌面分层玻璃表面

## ADDED Requirements

### Requirement: 工作窗口使用分层玻璃

桌面界面 SHALL 把主内容区、侧栏、输入坞和主要浮层声明为四档玻璃表面。主内容区 SHALL
持续采样窗口壁纸，正文与消息直接位于其上；卡片、表格、工具提示、提示条和模态内容 SHALL
保持既有实色表面，不在内部重复创建玻璃。

初稿见 [四态对照](../../assets/S0-overview.png) 与
[默认主题修订](../../assets/S5-default-overview.png)（v5 / 2026-09-21）。

#### Scenario: 默认主题没有用户壁纸

- **WHEN** 工作窗口使用默认主题且用户没有设置壁纸
- **THEN** 窗口底 SHALL 提供中性、非交互的拓扑线场作为玻璃采样信号
- **AND** 线场 SHALL 穿过主内容区、侧栏与输入坞并按各自材质强度被柔化
- **AND** 界面 SHALL NOT 退化为仅有透明度、边框与阴影的普通半透明卡片
- **AND** 默认线场 SHALL NOT 使用彩色氛围光斑或表达任何业务状态

#### Scenario: 用户设置壁纸

- **WHEN** 用户壁纸处于启用状态
- **THEN** 用户壁纸 SHALL 成为唯一的玻璃采样底
- **AND** 默认拓扑线场 SHALL NOT 叠加在用户壁纸之上

#### Scenario: 查看主内容区

- **WHEN** 工作窗口显示壁纸
- **THEN** 壁纸 SHALL 穿过主内容区并被低强度折射与柔化
- **AND** 主内容区 SHALL NOT 退化成遮住壁纸的实色工作纸

#### Scenario: 切换到亮色模式

- **WHEN** 界面使用亮色模式
- **THEN** 主内容区 SHALL 保留可辨认的背景明暗边界与玻璃内缘聚光
- **AND** 白色薄纱 SHALL NOT 把材质洗成普通白色或浅灰色面板

#### Scenario: 输入坞打开选择器

- **WHEN** 输入坞上方打开 Agent、文件或命令选择器
- **THEN** 输入坞是一块连续玻璃，选择器是更实的一块主要浮层
- **AND** 选择器内部的选项行 SHALL NOT 各自再创建玻璃表面

#### Scenario: 输入坞嵌套在主内容区

- **WHEN** 主内容玻璃与输入坞同时显示
- **THEN** 主内容材质 SHALL 由不接收交互的同层材质层承担
- **AND** 主内容容器 SHALL NOT 建立截断输入坞背景采样的 backdrop root
- **AND** 输入坞 SHALL 独立采样与主内容相同的窗口底，而不是均匀的已合成主内容色块

#### Scenario: 打开模态

- **WHEN** 用户从玻璃侧栏或输入坞打开模态
- **THEN** 模态遮罩正常覆盖下层玻璃
- **AND** 模态内容 SHALL 使用实色表面，不在玻璃上继续叠玻璃

### Requirement: 平台能力决定材质实现但不改变交互

同一表面角色 SHALL 根据平台能力解析为 macOS 原生玻璃、Chromium SVG 折射、CSS 模糊薄纱
或实色回退。材质选择 SHALL NOT 改变 DOM 顺序、tab 顺序、可访问名称、点击目标或业务状态。

#### Scenario: Windows 支持 SVG backdrop filter

- **WHEN** Chromium 能力探测确认支持 SVG `backdrop-filter`
- **THEN** 输入坞后的背景使用缓存的位移图产生连续折射
- **AND** 输入文字、图标、焦点环与点击层 SHALL 位于折射层之上，不参与折射

#### Scenario: WebKit 或浏览器预览不支持真实折射

- **WHEN** 当前环境不支持目标折射能力
- **THEN** 表面使用 CSS 模糊薄纱
- **AND** 不因缺少真实折射显示错误或隐藏内容

### Requirement: 降低透明度与失败回退

系统请求降低透明度，或材质初始化、生命周期同步失败时，全部玻璃表面 SHALL 同步退回既有实色
material token，并关闭模糊与折射。回退 SHALL 保留布局、焦点、输入和发送能力。

#### Scenario: 用户开启降低透明度

- **WHEN** `prefers-reduced-transparency` 为 `reduce`
- **THEN** 所有候选表面的模糊和折射 SHALL 为 `none`
- **AND** 主内容区、侧栏、输入坞与主要浮层 SHALL 使用不透明底色

#### Scenario: 原生材质层丢失

- **WHEN** macOS 原生材质层初始化失败或在宿主重建中丢失
- **THEN** DOM 输入坞 SHALL 始终可见、可聚焦、可输入和可发送
- **AND** 材质故障 SHALL NOT 产生覆盖点击区域的透明层

### Requirement: 折射刷新受性能边界约束

Chromium 折射 SHALL 按有限尺寸桶缓存位移图。连续 resize SHALL 合并到动画帧；静止、离屏或
窗口失焦时 SHALL NOT 持续生成位移图。

#### Scenario: 连续调整窗口大小

- **WHEN** 一个表面在同一帧内收到多次尺寸变化
- **THEN** 最多安排一次刷新
- **AND** 尺寸未跨桶时复用已有位移图

#### Scenario: 窗口失焦

- **WHEN** 桌面窗口失焦或表面离屏
- **THEN** 位移图刷新暂停
- **WHEN** 窗口重新聚焦且尺寸桶已改变
- **THEN** 恢复时只生成当前尺寸需要的一份位移图
