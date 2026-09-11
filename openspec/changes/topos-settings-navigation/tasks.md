# 任务

## UX 初稿与 spec

- [x] 改前／改后对照图（亮／暗两档）：`assets/draft-light-1240.png`、`assets/draft-dark-1240.png`；
      设计源 `assets/draft.html`（可重新渲染，`?dark=1` 切暗色）。
- [x] `design.md` 内嵌图片，标明屏幕编号、版本、日期与状态（S1–S2 · **v2** · 2026-09-10 · 初稿）；
      v1 的方案与它被替代的理由记在 `design.md`「版本」一节，两张 PNG 已按 v2 重出。
- [x] `proposal.md` 写明本 change 替代 `topos-archived-tasks/design.md` 里「已归档任务排在
      使用概览之后、记忆之前」那一条。
- [ ] **未经用户确认**：两件都只重排既有条目，未新增或删除任何一格；分组名与分组方案
      仍待用户拍板。v2 的两条（去掉左栏那行「设置」、「已归档」移到最后）来自用户看过
      实际效果后的反馈，已落进实现与图。

## 实现（Red → Green → Refactor → Wire）

- [x] Red：`test/app/composition/settings-nav.test.ts`（分组表的穷尽性、归属、顺序、
      端口缺席时整组收起）——模块不存在，用例整份红。
- [x] Red：`test/integration/settings-frame.test.tsx` 新增「左侧按分组摆」——
      `data-settings-pane-group` 还不存在，`groupOf('archived')` 为 `null`。
- [x] Green：新建 `src/app/composition/settings-nav.ts`（`SETTINGS_NAV` + `settingsNavOf` + `PANE_TITLES` / `PANE_DESCRIPTIONS`），`AppSettings.tsx` 的 `SettingsNav` 只读它。
- [x] Wire：`AppSettings.tsx` 删掉写死的 `item === 'security'` 分支与自排的那份顺序；
      `app-settings.module.css` 补一条 `.navHead + .navGroup` 的间距规则。
- [x] Red→Green：`PRIMARY_NAV` 改为 `助理 · 插件 · 我的文件 · 专家与技能`；
      `app.behavior.test.tsx` 同时钉数组顺序与**侧栏 DOM 的实际顺序**（Wire 的判据）。
- [x] Refactor：`sidebar-collapsed-tasks.test.tsx` 与 `palette-commands.test.ts` 里各自抄的
      那份一级导航顺序改为从 `PRIMARY_NAV` 推导——顺序只剩一处真相。

### v2（用户看过实际效果后的两条）

- [x] Red：`settings-nav.test.ts` 的组顺序断言改成「已归档」在最后；
      `settings-frame.test.tsx` 新增「左栏上写着字的只有组标题与每一格」——共 4 条红。
- [x] Green：`SETTINGS_NAV` 把 `archived` 挪到 `data-security` 之后。
- [x] Green + Wire：`AppSettings.tsx` 那行「设置」换成 `<div className={styles.navDrag}
    data-tauri-drag-region />`（**字去掉、拖拽把手留下**）；
      `app-settings.module.css` 把 `.navHead` 整条改写成 `.navDrag`（10px 空白）、
      把 `.navHead + .navGroup { margin-top: 4px }` 改指向 `.navDrag + .navGroup
    { margin-top: 0 }`、窄窗口那条 `display: none` 同样改指向——**全仓再无 `navHead`**
      （`grep -rn navHead src test` 无命中），没有留下选不中任何东西的死规则。

## 变异检验

| 变异                                                     | 红了几条 | 哪几条                                                                                         |
| -------------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------- |
| `archived` 挪进 `preferences` 组（`archived` 组留空）    | 2        | `settings-nav`「自成一组」、`settings-frame`「左侧按分组摆」                                   |
| `PRIMARY_NAV` 改回 `助理 · 我的文件 · 专家与技能 · 插件` | 2        | `app.behavior`「插件紧跟助理」、`palette-commands`「顺序跟着侧边栏」                           |
| 组标题只为 `data-security` 渲染（回到改前形态）          | 1        | `settings-frame`「左侧按分组摆」（组标题与分组不再一一对应）                                   |
| **v2**：`archived` 组挪回 `data-security` 之前           | 3        | `settings-nav`「已归档整组排在最后」「顺序只由分组表说了算」、`settings-frame`「左侧按分组摆」 |
| **v2**：把「设置」两个字加回那条拖拽区里                 | 1        | `settings-frame`「左栏上写着字的只有组标题与每一格」                                           |

五次变异后均以 SHA-256 逐字节还原核对（v2 三个文件的现值）：

- `src/app/composition/settings-nav.ts` `1266f5b4340666934b240c149c0c8cbe513422cf1df444b12e923246130847f9`
- `src/app/composition/AppSettings.tsx` `36e46fb893c07fe9f28b7e321788240be35c2e42804b463384999ce7ccdec596`
- `src/app/composition/app-settings.module.css` `20c9e96cd7051e34b598daa6c83a512a35a37640aa9371c7d718ae565d0e278d`
- `src/app/routing/nav.ts` `0f4bdeb95eb4166011ded688bf55ce27f2700c9111991f5bfcbc0af6f637af75`

## 已知口子

- **窄窗口下组标题整体不显示**（`@media (max-width: 640px)` 里的 `.navGroup { display: none }`）。
  这是既有行为：左栏在窄窗口变成横向滚动的一条，组标题会把它切碎。代价是窄窗口下分组
  这件事看不见——本次不动它，要动得先给横向排布一份自己的分组呈现。
- **窄窗口下弹窗内那处拖拽把手同样不显示**（`.navDrag { display: none }`）。与从前
  `.navHead` 的处理一致，不是本次新开的口子；窄窗口下弹窗外那层 `wrapProps` 仍在。
- **对照验收只做了初稿层面的图**，没有跑实现截图与初稿的逐项比对（本次是纯重排，
  每一格的内容与行为一字未动）。
