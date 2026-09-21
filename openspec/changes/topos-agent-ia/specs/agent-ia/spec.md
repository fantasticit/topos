# S1 Agent 信息架构：三页重排与称呼统一

2026-09-18，设计初稿，状态：初稿（待确认）。设计源 [build.mjs](../../assets/src/build.mjs)，
完整交互约定见 [design.md](../../design.md)。

![UX-01 插件页 · 亮色](../../assets/ux-01-plugins-tabs.png)
![UX-01 插件页 · 暗色](../../assets/ux-01-plugins-tabs-dark.png)
![UX-02 智能体页 · 亮色](../../assets/ux-02-agents-page.png)
![UX-02 智能体页 · 暗色](../../assets/ux-02-agents-page-dark.png)
![UX-03 小队两态 · 亮色](../../assets/ux-03-team-cards.png)
![UX-03 小队两态 · 暗色](../../assets/ux-03-team-cards-dark.png)
![UX-04 小队表单 · 亮色](../../assets/ux-04-team-editor.png)
![UX-04 小队表单 · 暗色](../../assets/ux-04-team-editor-dark.png)
![UX-05 一级导航 · 亮色](../../assets/ux-05-sidebar.png)
![UX-05 一级导航 · 暗色](../../assets/ux-05-sidebar-dark.png)

## 判据

### 称呼（屏 UX-01 ～ UX-05）

- 桌面端界面源码里**没有任何一处面向用户的「专家」字样**：判据是
  `@topos/app` / `@topos/ui` 的 `src/` 与 `@topos/plugin-team` 的 `src/surface/`
  下，所有**字符串字面量与 JSX 文本节点**都不含「专家」。注释不在此列。
- 事件与召唤文法里的 `expert` / `team` 一个字不动；`SummonRef.kind` 仍是
  `'expert' | 'team'`，历史会话重放不受影响。

### 插件页（屏 UX-01）

- 「插件」页摆得出「技能」这一档；
- 「插件」页**不再**摆「外部 Agent」这一档；
- 旧路由 `expert-skills` 与 `workflows` 落到「插件」页，不是一片空白，
  且**停在技能那一档**（它们从前指的就是那一档）。
- 输入框里那条「管理技能」同样停在技能那一档，不落在一页能力开关上。

### 智能体页（屏 UX-02）

- 二级导航三项：`Agent`、`Agent 小队`、`外部 Agent`；**没有**「项目群聊」，
  **没有**独立的「远程连接」（它在「外部 Agent」那一档里）。
- 「Agent」那一档分两节：**已安装的 Agent**（召唤目录，自「Agent 与技能」页迁入）
  与**本工作区的 Agent**。**同一位不许在这一屏上出现两次**——召唤得动的那些只由
  上面那一节列，下面那一节只列主协调 Agent 与工作区自己配的角色。
- 宿主不给召唤目录那个位置时（或一位都装不到），上面那一节整个不出现，
  下面那一节仍在——不是一片空白。
- 「Agent 小队」那一档摆得出「组建 Agent 小队」主按钮，点开是小队表单。
- Agent 列表里**工作区自建的那些**摆得出编辑入口；内置 Agent 不摆。
- 宿主不给外部 Agent 那个位置时，「外部 Agent」这一档**只剩「远程连接」**，
  不是一处错误，也不是一片空白。

### Agent 小队列表（屏 UX-03）

- 同一个列表同时列得出 `source === 'package'` 与 `source === 'team-md'` 两支。
- 工作区自建的那一支摆得出「⋯」（编辑小队 / 删除小队）；
  随应用提供的那一支**一个更多操作都没有**。
- 两支的区别**不只靠颜色**：一支带「工作区」标记，一支带「随应用提供」标记。
- 点一张小队卡是**开一个新任务并带上这个小队**，不是打开群聊。

### 小队表单（屏 UX-04）

- 表单里有「能力介绍」与「擅长领域」两格，填了之后随 `team.save` 落进
  `TEAM.md` 的 `displayDescription` 与 `tags`。
- 「试试这样问我」那一格与上面两格同样落地，写进 `TEAM.md` 的 `quickPrompts`。
- **一格都没填就整栏不写**：发出去的配置里没有 `displayDescription` / `tags` /
  `quickPrompts` 这几栏，不是几张空表。
- 名称、协作目标、主协调 Agent 三项缺一不保存，就地说清缺什么。

### 一级导航（屏 UX-05）

- 一级导航里**没有**「专家与技能」这个入口。
- 命令面板里也没有它。

## 不变的部分

- `summon.select` / `team.save` / `team.read` / `summon.remove` 四条 RPC 的形状一个字不改。
- `TEAM.md` 的文法（`TEAM_FRONTMATTER_KEYS` 等闭集）本 change 一个键不加，
  一个字不改——`quickPrompts` 那一格由 `feat/team-quick-prompts` 加，这边只消费。
- 颜色一律走既有 token，亮 / 暗两档都不新增色值。

## 检查项

亮 / 暗主题；窄窗口下二级导航与小队行不横向溢出；小队名称超长时截断且悬停给全名；
键盘可达「组建 Agent 小队」与每张卡的「⋯」；空态（一个 Agent／一个小队都没有）。
