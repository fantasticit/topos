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

- [ ] 三条扫描式守卫用例（各绑自己那个包的目录常量，见 design.md D2）。
- [ ] `@topos/app` / `@topos/ui` 的界面文案逐处改名。
- [ ] `rules/user-facing-copy.md` 术语表补两行。

## 2. 技能进插件页

- [ ] `AppPanes.tsx` 的 `page === 'plugins'` 分叉：技能那一档进插件页。

## 3. 三种队合一

- [ ] 「Agent 小队」列表同时容纳 `summon.teams` 两支与工作区登记的那一份。
- [ ] 删「团队」页签与 `TeamCatalog`（**先证明零消费者**）。

## 4. 页面重组

- [ ] 「外部 Agent」经 `SurfaceContext.externalAgentsSlot` 迁入智能体页。
- [ ] 「远程连接」并入「外部 Agent」。
- [ ] 删「项目群聊」（**先证明零消费者**）。
- [ ] 「专家与技能」一级导航入口消失；旧路由落到插件页。

## 5. 补能力

- [ ] 智能体页「组建 Agent 小队」按钮（复用 `TeamBuilder`）。
- [ ] Agent 卡片编辑入口（复用 `AgentEditor`）。
- [ ] 小队表单加「能力介绍」（`displayDescription`）与「擅长领域」（`tags`）。

## 已知口子

1. **「试试这样问我」那一格只留了位置，没落地。** `TEAM.md` 的
   `TEAM_FRONTMATTER_KEYS` 是闭集，今天没有 `quickPrompts`，
   `feat/team-quick-prompts` 那条分支正在加。**等它合入后接上**：
   表单里那一格已经画好并用 `TODO` 标着，接上要做的是
   ① `TeamDraft` 加一栏 `quickPrompts`；② 表单那一格从占位换成可编辑的标签输入；
   ③ 序列化那侧由那条分支负责，本 change 不碰。
2. **`@topos/cli` 与 `@topos/core` 里的「专家」字样没改。** 那是另一个宿主的界面
   与模型面的措辞（工具描述、`TEAM.md` 的语法错误提示），范围与判据都与桌面端
   那三页不同。守卫用例也因此不扫它们。
3. **`@topos/experts` 一个字没改，也一条都不扫。** 照抄进来的第三方素材。
