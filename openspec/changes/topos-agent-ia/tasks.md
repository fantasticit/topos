# 任务

## 0. UX 初稿与 spec（本提交）

- [x] 五屏初稿，亮 / 暗各一份，随仓存 `assets/`；设计源 `assets/src/`（可重跑）。
- [x] `design.md` 与 `specs/agent-ia/spec.md` 内嵌图片、标明屏号 / 版本 / 日期 / 状态。
- [x] 交互约定（入口、主动作、取消返回、空态、破坏性确认、禁用、主题）写进 design.md。
- [ ] **未决**：初稿状态是「待确认」。用户尚未对着图逐屏确认，
      不得把「初稿已生成」写成「用户已确认」。

重跑初稿：

```
node openspec/changes/topos-agent-ia/assets/src/build.mjs
# 亮色
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless --disable-gpu \
  --hide-scrollbars --force-device-scale-factor=2 --window-size=1120,470 \
  --screenshot=ux-02-agents-page.png file://<abs>/src/ux-02-agents-page.html
# 暗色：把 <html lang="zh"> 换成 <html lang="zh" data-scheme='dark'> 后同样截
```

## 1. 改名（面向用户的「专家」→「Agent」、「专家团」→「Agent 小队」）

- [x] 三条扫描式守卫用例（各绑自己那个包的目录常量，见 design.md D2）。
- [x] `@topos/app` / `@topos/ui` 的界面文案逐处改名（33 + 6 处）。
- [x] `control/rules/user-facing-copy.md` 术语表补三行，并如实登记这一行有机检、其余没有。

## 2. 技能进插件页

- [x] `AppPanes.tsx` 的 `page === 'plugins'` 分叉：技能那一档进插件页，插件排在它前面。

## 3. 三种队合一

- [x] 「Agent 小队」列表同时容纳 `summon.teams` 两支，各自标出来源（`teamEditable`）。
- [x] 删「团队」页签与 `TeamCatalog`，以及它独占的 `listTeams` / `readTeamCharter` /
      `HostActions.readTeam` / `live.teams`（零消费者的证明写在提交信息里）。

## 4. 页面重组

- [x] 「外部 Agent」经 `SurfaceContext.externalAgentsSlot` 迁入智能体页。
- [x] 「远程连接」并入「外部 Agent」。
- [x] 召唤目录经 `SurfaceContext.agentCatalogSlot` 迁入智能体页（见 design.md D7）。
- [x] 删「项目群聊」及其独占的四个文件与四格上下文（零消费者的证明写在提交信息里）。
- [x] 「Agent 与技能」一级导航入口消失；旧路由落到插件页的技能档（design.md D8）。

## 5. 补能力

- [x] 智能体页「组建 Agent 小队」按钮（`TeamCatalogView` 本来就有，现在它是唯一入口）。
- [x] Agent 卡片编辑入口（`AgentCatalogView` 本来就有，现在它是唯一入口）。
- [x] 小队表单加「能力介绍」（`displayDescription`）、「擅长领域」（`tags`）与
      「试试这样问我」（`quickPrompts`）三格，并钉住「一格都没填就整栏不写」。

## 已知口子

1. **`team_create` 那条工具写不出展示面字段**（`displayName` / `displayDescription` /
   `tags` / `quickPrompts` 一个都没有）。于是模型建的小队没有展示面，只有界面建的有。
   **这是既有的不对称，不是本 change 引入的**，也不在本 change 的范围里。
2. **`@topos/cli` 与 `@topos/core` 里的「专家」字样没改。** 那是另一个宿主的界面
   与模型面的措辞（工具描述、`TEAM.md` 的语法错误提示），范围与判据都与桌面端
   那三页不同。守卫用例也因此不扫它们。
3. **`@topos/experts` 一个字没改，也一条都不扫。** 照抄进来的第三方素材。
4. **`TeamDisplay`（`plugin-team/display.ts`）没有 `tags` / `quickPrompts` 这两栏**，
   宿主取它们走的是直读。要在小队详情里摆开场白，照 `tags` 那条路走，别去扩
   `teamDisplayOf`——那会造出零消费者字段。
