# 协作中心：Agent 运行时与 Agent 页

## ADDED Requirements

### Requirement: 本机运行时那几家由一份词表说了算，`antigravity` 在内

`@topos/plugin-team` 的 `LOCAL_AGENT_PROVIDERS` SHALL 与 `@topos/plugin-external-agent`
的 provider 闭集逐字相同：`claude`、`codex`、`gemini`、`antigravity`。

#### Scenario: 四家都收

- **WHEN** 一份 Agent 档案的 `runtime.provider` 是这四个之一
- **THEN** `parseAgentProfile` SHALL 解析成功

#### Scenario: `antigravity` 是受支持的运行时

- **WHEN** 一份 Agent 档案的 `runtime.provider` 是 `antigravity`
- **THEN** 它 SHALL 与另外三家一视同仁，可被指派为小队成员

#### Scenario: 旧名不再受支持

- **WHEN** 一份 Agent 档案的 `runtime.provider` 是 `claude-code`
- **THEN** `parseAgentProfile` SHALL 抛错（不迁移、不兜底）

### Requirement: 运行时候选来自「Agent 运行时」那一档的配置

创建与编辑 Agent 时那张运行时表 SHALL 由宿主经 `SurfaceContext.agentRuntimes` 喂进来，
界面这一侧 SHALL NOT 自己扫描本机。

![UX-01 Agent 运行时那一档](../../assets/ux-01-agent-runtime.png)

（版本 v1 · 2026-09-19 · 初稿 · 设计源 `assets/mock.html`）

#### Scenario: 在那一页改了程序路径

- **WHEN** 用户在「Agent 运行时」那一档把某个运行时的程序路径改成另一个
- **THEN** 创建 Agent 时选中该运行时并保存，落进档案的 `runtime.command` SHALL 是新的那个

#### Scenario: 在那一页配了模型

- **WHEN** 某个运行时档案上配了模型
- **THEN** 基于它创建 Agent 时，表单里的模型一格 SHALL 以该模型为缺省

#### Scenario: 宿主不喂这一格

- **WHEN** `agentRuntimes` 缺席
- **THEN** 运行时表 SHALL 只剩「Topos 内置运行时」加已存档案里出现过的远程
- **AND** 这 SHALL 是一处明确的降级（说明文字指向运行时那一档），不是错误

#### Scenario: 停用的运行时不进候选

- **WHEN** 某个运行时档案 `enabled` 为假
- **THEN** 它 SHALL NOT 出现在运行时表里

### Requirement: 「Agent 运行时」是运行环境那一组里唯一一档

左侧导航 SHALL NOT 再有「管理 Agent」与「本机发现」两项；「外部 Agent」SHALL 改称
「Agent 运行时」。

#### Scenario: 导航项

- **WHEN** 打开协作中心
- **THEN** 导航 SHALL 只有「Agent」「Agent 小队」与「Agent 运行时」三项

#### Scenario: 内部标识不动

- **WHEN** 界面文字改称「Agent 运行时」
- **THEN** `external-agent.*` RPC、`topos.external-agent` 配置命名空间与能力块 id
  SHALL 一个字节不动

### Requirement: Agent 页同时装成品包与本工作区的 Agent

![UX-02 Agent 页](../../assets/ux-02-agent-page.png)

（版本 v1 · 2026-09-19 · 初稿 · 设计源 `assets/mock.html`）

#### Scenario: 两节

- **WHEN** 宿主递进 `agentCatalogSlot`
- **THEN** Agent 页 SHALL 上下两节：上节是随应用提供的成品包，下节是本工作区自己创建的 Agent

#### Scenario: 宿主不给成品包目录

- **WHEN** `agentCatalogSlot` 缺席
- **THEN** 上节 SHALL 整个不出现，下节与「添加 Agent」照常在

#### Scenario: 区别不靠颜色

- **WHEN** 两节同屏
- **THEN** 本工作区那一节的每一项 SHALL 摆编辑与删除入口，成品包那一节 SHALL NOT 摆

#### Scenario: 「添加 Agent」

- **WHEN** 用户点页面标题头右上的「添加 Agent」
- **THEN** SHALL 进入创建表单；保存后落进「本工作区」那一节

### Requirement: 添加 / 编辑 Agent 的表单与组建小队表单同一档版式

![UX-03 添加 / 编辑 Agent 表单](../../assets/ux-03-agent-form.png)

（版本 v1 · 2026-09-19 · 初稿 · 设计源 `assets/mock.html`）

#### Scenario: 同一档版式

- **WHEN** 两张表单各自渲染
- **THEN** 两者的栅格元素 SHALL 带同一枚版式类（`builderGrid`），各自的专有类并写在旁边

#### Scenario: 表单里选运行时

- **WHEN** 用户在表单里选一个运行时并保存
- **THEN** 档案上的 `runtime` SHALL 是该候选对应的运行方式（含 `provider` 与 `command`）

## REMOVED Requirements

### Requirement: 界面自行扫描本机命令行 Agent

**理由**：「哪些运行时可用」从此只有一个主人（`@topos/plugin-external-agent` 那份配置）。
两处扫描会得出两张互相矛盾的表，而界面说不出哪一张作数。

**迁移**：没有迁移路径，用户在「Agent 运行时」那一档配置运行时；那一档的缺省档案表里
Claude Code、Codex 与 Antigravity CLI 各有一条。
