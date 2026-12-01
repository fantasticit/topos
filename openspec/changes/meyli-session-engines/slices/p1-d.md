# P1-d 回执：权限四档

2026-12-01 · 实现代理 · 依据 `slices/p1-plan.md`（§1.6、§2.1（5）、§2.2 落点表 P01/P02/N03–N06/S10、§4 P1-d 行、§6 切片表）、`slices/p1-a.md`、`slices/p1-0.md` §1、`specs/engine/boundary.md`（含「P1/P2 取舍」「文案批准」「自主推进授权」）、获批初稿 `assets/s02-permissions-v3-*.png`、`assets/s10-full-access-v3-*.png`、`design.md` §10。未提交。路径一律相对仓库根。

只做平台一侧的权限四档：菜单、档名与说明、禁用态、S10 二次确认沿用、选择写入提交档位。不做宿主校验（P1-b）、下拉引擎行与 `address.engine` 赋值（P1-c）、插件档位映射与授权卡（P1-e）。

## 0. 取舍（按推荐，用户已授权「全部按推荐推进」）

| #   | 事项                                         | 采用                                                                                                                                                                     | 依据                                                          |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| T1  | 选主模型时的权限菜单                         | 保持现状：`ComposerPermission` 一字未改，三档、说明句、确认按钮照旧                                                                                                      | boundary「选主模型时权限菜单不改」（D1）                      |
| T2  | 不可执行档                                   | 只禁用、不加说明：原生 `disabled`（退出键盘顺序、不响应点击）+ 不可用光标 + 不响应悬停 + 文字降为禁用色                                                                  | boundary「不可执行档位只禁用不加说明」（D7①）                 |
| T3  | 菜单底部总体说明                             | 引擎菜单未举起确认时**不摆**（隐藏「当前操作在安全沙箱约束内执行，超出范围时将请求授权。」整句；不截半句，以免造新文字）                                                 | boundary「P3 前引擎会话隐藏『超出范围时将请求授权』」（D7②）  |
| T4  | 危险档说明里的档名                           | 引擎菜单举起「完全放行」确认时说明句改用「完全放行」：「完全放行会让命令绕过沙箱：工作区边界不再生效，模型可以修改本机上的任何文件。」确认按钮沿用「了解风险，关闭沙箱」 | boundary「统一用『完全放行』」                                |
| T5  | 「完全放行」的确认                           | 沿用三档菜单的二次确认：第一下只举起确认，确认那一下才换档；关菜单即清掉举起状态                                                                                         | boundary「完全放行每工作区走现有二次确认 S10」                |
| T6  | 缺省档 / 换行后当前档不可用                  | 缺省「越界询问」；用户选过且该行支持即用它；否则回到缺省档；缺省档也不可用时取最低的受限档；**绝不自动落到「完全放行」**                                                 | p1-plan §2.1（5）「不降级、不升级」由宿主守；界面不替用户放宽 |
| T7  | 行上未给档位表（例如引擎列表尚未返回）       | 四档都可选，交给宿主按行校验拒收                                                                                                                                         | 界面不猜；P1-b「不在行的档位内即拒」                          |
| T8  | 会话已绑定某档（`engineBinding.permission`） | 以绑定档为起点；换作用域（工作区 × 会话）即作废用户上一次的选择                                                                                                          | p1-plan §2.1（6）①                                            |
| T9  | 接管重发                                     | 带上次提交的同一档（`lastUserPermission`）                                                                                                                               | 与模型选择的接管重发同一规矩；缺档会被宿主拒收                |
| T10 | 引擎授权卡正文（copy-drafts A.3 已批五句）   | **不在本切片**：授权卡、同意记录（引擎 × 工作区 × 档位）与「完全放行」确认即视为授权，都在插件里，归 **P1-e**（p1-plan §2.2 第 5 条、§6 切片表 P1-e 行「同意记录」）     | p1-plan 切片划分                                              |

没有新增任何未获批文字：档名 N03–N05 与「只读」、说明 N06、危险档说明（现有句，档名按裁决统一）、确认按钮（现有）、触发器 `title`「权限：{档名}」（现有格式）。

## 1. 改动

| 包        | 文件                                                                       | 改动                                                                                                                                                                                                                      |
| --------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| topos-ui  | `src/shared/lib/slash.ts`                                                  | 新类型 `EnginePermissionChoice`（四档，与插件契约 `SessionEnginePermission` 同一组取值；本包不依赖插件契约）；`ComposerPayload.permission?`                                                                               |
| topos-ui  | `src/shared/lib/sandbox-labels.ts`                                         | 全仓唯一档名表里加引擎那一张：`ENGINE_PERMISSION_LABELS`（「只读」复用三档表）、`ENGINE_PERMISSION_HINTS`（只有「自动」）、`ENGINE_UNRESTRICTED_NOTE`、`enginePermissionLabelOf`                                          |
| topos-app | `src/features/conversation/model/composer/engine-permission.ts`（新）      | 判据唯一一份：`enginePermissionRows`（四行与禁用）、`effectiveEnginePermission`（T6/T7）、`withEnginePermission`（提交那一下才带 `permission`）、`horizontalShiftOf`（菜单横向避让视口）                                  |
| topos-app | `src/features/conversation/ui/composer/engine-permission-context.ts`（新） | `useEngineComposerPermission(scope, engine)`（T8 作用域与绑定起点）、上下文 `ComposerEnginePermissionContext`、`ComposerAddressScope`（把「这一句交给谁」与引擎档位两份上下文一起给，输入坞只换一行开闭标签）             |
| topos-app | `src/features/conversation/ui/composer/ComposerEnginePermission.tsx`（新） | 四档菜单：盾牌触发器（危险档换警示盾）、四行（「自动」行带说明格）、禁用档、举起确认后说明在选项组之后、确认在说明之后；面板挂进浮层容器那一刻量一次：横向避让视口、纵向用现有 `useCeilingAwareHeight` 收在头顶剩余空间内 |
| topos-app | `src/features/conversation/ui/composer/engine-permission.module.css`（新） | 只用语义变量；面板宽 `min(280px, 100vw - 32px)`、选项组间距、说明列、禁用态光标、说明分隔线                                                                                                                               |
| topos-app | `src/features/conversation/ui/composer/ComposerFooter.tsx`                 | 有引擎上下文时摆四档菜单，否则原样三档；`external` 判据未动（归 P1-c）                                                                                                                                                    |
| topos-app | `src/features/conversation/ui/composer/ComposerDock.tsx`                   | 按 `address.engine` 算档位状态、经 `ComposerAddressScope` 下发；`onSend` 经 `withEnginePermission` 带 `permission`                                                                                                        |
| topos-app | `src/features/conversation/ui/composer/composer-address.tsx`               | `ComposerEngineFact` 加两个可选格：`permissionLevels`（行声明的可用档）、`permission`（会话绑定记下的档）。`draftAnswerOf` 不变，插件读不到这两格                                                                         |
| topos-app | `src/features/conversation/data/session-commands.ts`                       | `submitTurn` 末位加 `permission?`，有才带进 `session.submit`                                                                                                                                                              |
| topos-app | `src/app/composition/app-flows.ts`、`live-state.ts`、`live-state-types.ts` | `sendLive` 传 `payload.permission`；`local-user` 记下 `permission`，`submitErrorOf` → `takeoverAndResend` 重发带同一档                                                                                                    |

`AppComposer.tsx` 与模型下拉（`ComposerModel`）一行未改，避免与 P1-c 冲突。输入坞的改动只有：一处 hook 调用、开闭标签各一行、`onSend` 里一行。

## 2. 没有引擎选择时行为不变

- 平台没有任何代码给 `ComposerAddress.engine` 赋值（P1-c 才赋），所以 `useEngineComposerPermission` 恒为 `undefined`：底栏渲染的仍是 `ComposerPermission`，提交请求里没有 `permission` 这一格。
- 用例：「没有引擎选择时仍是原来的三档沙箱菜单」「没有档位时请求里没有这一格」；浏览器用例「没有引擎选择时主模型那一路仍是三档」；既有 `test/integration/sandbox-full-access.test.tsx` 8 条全绿。

## 3. 测试（先红后绿）

先写用例并确认变红（两份新文件因模块不存在整文件红；`p1d-engine-permission-submit` 3 条中 2 条红，第 3 条「没有档位时没有这一格」实现前即绿，是防回归守卫），再实现。import 一律 `@/`，不断言文案与颜色。

| 文件                                                                                        | 条数 | 覆盖                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/topos-app/test/features/conversation/model/composer/engine-permission.test.ts`    | 10   | 四行顺序与禁用；未给档位表时全可选；缺省档；选过且支持；换到不支持的行回缺省；缺省也不支持取最低受限档、只剩「完全放行」时为空；完全放行只在用户选过时成立；横向避让三种几何                                                                                                   |
| `packages/topos-app/test/features/conversation/ui/composer/engine-permission-menu.test.tsx` | 13   | 禁用档点了不换档；受限档一点就换；完全放行先举确认、确认才换、菜单关闭；完全放行未声明时禁用、确认摆不出；只有「自动」带说明格、未举起不摆总体说明；触发器档位与危险标记；底栏两种模式切换；交给插件收件人时不摆；档位状态钩子（缺省、改选、换作用域重置、绑定起点、换行回落） |
| `packages/topos-app/test/app/composition/p1d-engine-permission-submit.test.ts`              | 3    | `sendLive` → `session.submit` 原样带 `permission` 且 `sandboxMode` 不变；没有档位时没有这一格；接管重发带同一档                                                                                                                                                                |

### 受影响范围回归

| 范围                                                                                                                                       | 结果                     |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------ |
| topos-app `test/features/conversation` + `test/app/composition` + `test/features/models` + `test/integration/sandbox-full-access.test.tsx` | 86 个文件 / 269 条，全绿 |
| topos-ui：改动的两个文件没有直接用例（类型与常量表），由 topos-app 用例与类型检查覆盖                                                      | —                        |

### 浏览器用例 `tools/p1d-browser.test.mjs`（夹具 `packages/topos-app/test/p1d-engine-permission.{html,fixture.tsx}`）

真实 `AppComposer` 底栏，引擎上下文给三档（模拟某引擎只读档不可执行）。亮 / 暗 × 430 / 1100 × 减少动态效果开 / 关共 8 组，另 1 条主模型三档不变：

- 菜单与举起确认后的菜单都在视口内，页面不横向溢出，每行文字与行内元素不溢出所属行；
- 禁用档：`disabled`、计算光标 `not-allowed`、强点后不换档、键盘遍历（WebKit 用 `Alt+Tab`）只经过三个可用档；
- 只有「自动」带说明格；举起确认后说明在选项组之后、确认在说明之后；键盘回车只举起确认，点确认后才换档且触发器带危险标记；
- 减少动态效果时菜单、各行与浮层动效层的过渡 / 动画时长都 ≤ 0.01s。

本代理在本机已跑：Chromium 9/9 通过，WebKit 9/9 通过（截图核对与初稿一致，见 §5）。**仍需指挥在沙箱外复跑并留存截图**；这是浏览器夹具证据，不是桌面真机证据。

### 静态检查与门禁

- typecheck：topos-app、topos-ui `tsc --noEmit` 通过（topos-ui 需要 `@topos/core` 的 dist，先用 `pnpm --filter @topos/core build` 重建了被忽略的 dist）。
- ESLint `--max-warnings=0`（全部改动与新增 ts/tsx/mjs）通过；Prettier 检查通过。
- 插件边界门禁：`platform-neutral-vocabulary` 只剩基线 1 条（`online-update.rs -> work`）；`platform-plugin-ownership` 只剩基线两项（`r35-attach-readiness.test.ts` 的 `memory`、`online-update.rs` 的 `work`）；`platform-test-tree-isolation` 通过。**本切片没有新增命中**，平台代码、测试与夹具只用「示例插件 / 示例引擎 / 示例工作区」与中性标识。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS（tier=delta）。5 条 info 都是分支上已有的 control 变更，不是本切片引入。

## 4. 变异检验

每处改坏一处 → 跑三份 P1-d 用例 → 记录变红 → 用 Edit 逐字节还原；还原后按改动前记下的 shasum 校验四个文件全部 OK，用例 26/26 全绿。

| #   | 改坏哪里                                                          | 变红                                                                       |
| --- | ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| M1  | `enginePermissionRows` 的 `disabled` 恒为 `false`（不支持档可点） | 3 条（模型层四行禁用、菜单禁用档点了不换档、完全放行未声明时禁用）         |
| M2  | `ComposerEnginePermission` 去掉举起确认分支（危险档一点即提交）   | 2 条（完全放行先举确认、举起后才摆说明）                                   |
| M3  | `effectiveEnginePermission` 兜底不排除「完全放行」                | 1 条（缺省档也不支持时绝不自动落到完全放行）                               |
| M4  | `sendLive` 不把 `payload.permission` 交给 `submitTurn`            | 1 条（带了档位就原样发出）                                                 |
| M5  | `ComposerFooter` 忽略引擎上下文（恒摆三档）                       | 1 条（有引擎选择时摆四档）                                                 |
| M6  | 浏览器层：面板横向位移恒为 0（不避让视口）                        | Chromium 4 条（430 宽四组全部「权限菜单越出」），1100 宽不受影响，符合预期 |

6 处全部被杀死。

## 5. 与获批初稿对照

| 初稿要素（S02 / S10，design §10 v3）                                 | 实现                                                       | 偏离与理由                                                    |
| -------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------- |
| 触发器盾牌 + 档名「越界询问」+ 折角                                  | 同；危险档换警示盾（沿用三档菜单）                         | 无                                                            |
| 四档一组：只读 / 越界询问 / 自动 / 完全放行，行距统一                | 同，选项组间距 6px                                         | 初稿里每行的虚线框是「新增 / 改动」标记，不是产品样式，未实现 |
| 「自动」行说明与档名同一内容列                                       | 同（`data-engine-permission-hint`）                        | 无                                                            |
| S02 底部说明「当前操作在安全沙箱约束内执行，超出范围时将请求授权。」 | **不摆**                                                   | 用户后续裁决：P3 前引擎会话隐藏此句（T3）                     |
| S10 举起确认：说明在选项组之后、确认在说明之后                       | 同                                                         | 说明句档名统一为「完全放行」（T4，用户裁决）                  |
| 菜单按真实锚点视口避让、约束可用高度                                 | 同：横向 `horizontalShiftOf`，纵向 `useCeilingAwareHeight` | 无；430 宽截图里面板右缘收在视口内 16px                       |
| 禁用档                                                               | 初稿未画（S02 画的是四档全可用的行）                       | 按裁决只禁用、不加说明（T2）                                  |

截图核对（本机 Chromium / WebKit 浏览器夹具，亮暗 × 430 / 1100）：四行顺序、「自动」说明位置、举起确认后说明与确认的先后、窄窗下面板左移入视口，均与 S02 / S10 一致。**未做桌面真机截图**，需指挥按 `rubric:ux#design-evidence` 与真机证据规则补。

## 6. 已知口子与后续切片接线

- **P1-c**：给 `ComposerAddress.engine` 赋值时须一并填 `permissionLevels`（来自 `session.engines.list` 该行的 `permissionLevels`）与 `permission`（来自会话 `engineBinding.permission`）；不填 `permissionLevels` 时菜单四档全可选、由宿主拒收（T7）。被持有的引擎会话里底栏要显示，还需 P1-c 把 `external` 判据改为「有收件人，或有归属且没有 `engineBinding`」（今天归属会话整格收起）。在那之前，四档菜单在真实界面上不会出现——这是平台切片「无插件声明时一字不变」的预期。
- **P1-b**：宿主须对 `modelSelection.kind = 'engine'` 强制要求 `permission` 并按行校验；本切片只保证界面在有引擎选择时总会带上一档（除 T6 末项：一行只支持「完全放行」且用户未确认时不带，宿主应拒收）。
- **P1-e**：授权卡五句（copy-drafts A.3）、同意记录与「完全放行确认即视为该工作区授权」都在插件里，由 P1-e 实现（T10）。各引擎每行的 `permissionLevels` 收窄（Claude Code 无只读、「自动」按模型 `supportsAutoMode`；Codex 未实测的组合不放出）也由 P1-e 的模型目录给出，平台只按声明禁用。
- 一行只支持「完全放行」时触发器档名为空（只剩盾牌图标），直到用户在菜单里确认。用 p1-0 的矩阵，当前两家都不会出现这种行，未另加文字。
- 键盘：沿用三档菜单的交互——菜单经浮层挂在文档末尾，键盘从触发器出发要先经过输入框其余控件才进入菜单；按 Esc 关菜单这一行为三档菜单本来就没有，本切片未新增。
