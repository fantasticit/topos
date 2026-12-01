# P1-c 回执：模型下拉的引擎行与输入区接线

2026-12-01 · 实现代理 · 依据 `slices/p1-plan.md` §2.1（7）（8）、§4 P1-c 行、`specs/engine/boundary.md`（含「P1/P2 取舍」）、`slices/p1-a.md`，以及获批初稿 `assets/s01-models-v3-*.png`、`assets/s13-header-option-v3-*.png`。分支 `codex-ux6-engine-p1c`，基于 P1-a。未提交。路径一律相对仓库根。

只做 P1-c：平台下拉的引擎行插槽（M01）与触发器引擎图标（M02）、`kind: 'engine'` 选择、按 `engineBinding` 恢复选择、被持有的引擎会话不再收起模型与权限控件、已有对话的会话里选引擎行时另开会话并带过输入。**没有新增任何界面文字**：引擎名、来源名、模型名都来自数据；空态、占位、按钮都沿用现有文字。

## 0. 按推荐执行的取舍（用户授权「全部按推荐推进」）

| #   | 取舍                                                                                                                                                                                                         | 依据                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| T1  | 引擎行的数据放进 `ComposerModel` 的独立属性 `engineModels`，不并进 `models`。主模型行的兼容判断、隐藏档案、模型组都不碰引擎行                                                                                | plan §2.1（8）「二选一，评审时定」，选了不污染 `ListedModel` 的那一种                             |
| T2  | 引擎组排在用户配置的连接组之后；按 `sourceId` 只在引擎行之间归并，同名来源也不与连接组合并                                                                                                                   | boundary「API 连接与引擎同名组并存靠引擎标识区分」；初稿只画了引擎组                              |
| T3  | 行内顺序：模型名与能力小字 → 选中勾 → 引擎标识（图标 + 引擎名），标识贴行右侧                                                                                                                                | 照初稿 S01 的像素排布（勾在标识左侧）                                                             |
| T4  | 触发器：选中引擎行时用引擎图标**替换**通用图标，读屏经 `aria-label` 读到引擎名；查不到图标时仍用通用图标                                                                                                     | approval M02 原文「身份图标改为选中引擎图标」。初稿里两枚图标并排，见 §2                          |
| T5  | 「另开会话」的判据：会话没有对话、也没有别家归属时留在原会话；已有对话或已归别的插件时另开；引擎会话（有 `engineBinding`）里换主模型、模型组或别的引擎也另开；同一引擎换模型留在原会话                       | boundary「已有梅莉对话的会话里选引擎行→自动新建会话并带过输入，归属不转让」；指挥对齐 P1-b 的说明 |
| T6  | 另开会话走「预填」同类的专用入口：明确新建，不复用空会话；草稿（正文与附件同一序列化）**先同步从原会话取走**再请求导航，避免离开确认把被带走的草稿再问一遍；没开成（离开确认被取消、或建会话失败）就原样放回 | 现有 `composeTask` 约定「召唤、预填等专用入口仍明确创建」                                         |
| T7  | 兜底：提交撞上 `SESSION_ENGINE_NEEDS_NEW_SESSION` 且这一句带引擎选择时，新建会话、记下同一选择，以同正文、同附注、新 `inputId` 重发**一次**；新会话里再撞同码照常报错                                        | 指挥对齐 P1-b：「宿主未写任何东西，重发安全」                                                     |
| T8  | 引擎行列表在模型菜单挂上时问一次（打开旧会话时触发器要画出那一行），每次打开菜单再问一次；同一工作区同一时刻只发一个请求；宿主没有这个方法或出错时就是没有引擎行，不加提示                                   | 「没有插件声明时行为不变」                                                                        |
| T9  | 待答（有挂起请求）那一摆的模型菜单也走同一个选择口子（另开会话时带走主草稿）；它原本的收起判据（只看收件人）不动                                                                                             | 不夹带无关改动                                                                                    |

## 1. 改动

### topos-ui（平台，中性）

| 文件                                                           | 改动                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/features/models/model/model-selection.ts`                 | `ModelSelection` 加第三种 `EngineModelSelection { kind: 'engine'; owner; engineId; ref }`；`sameEngineChoice`                                                                                                            |
| `src/platform/host/contracts/session-engine-listings.ts`（新） | `ComposerEngineModel`：一条引擎模型行的界面形状                                                                                                                                                                          |
| `src/features/models/ui/ComposerEngineRows.tsx`（新）          | 引擎行分组渲染、行右侧引擎标识（`data-engine-mark` / `data-engine-brand`，`BrandIcon` 查不到图标时不放占位）、触发器引擎图标（`role="img"` + `aria-label`）、搜索与筛选（能力缺省即未知，不命中「支持思考 / 图像输入」） |
| `src/features/models/ui/ComposerModel.tsx`                     | 新属性 `engineModels`、`renderEngineSourceIcon`；有引擎行也算有菜单；选引擎行只经 `onChange` 写 `kind: 'engine'`，不调 `onSelect`（那是改主模型默认）；选中引擎时主模型行不再标选中、触发器标签与图标换成引擎行          |
| `src/features/models/ui/composer-model.module.css`             | `.row > .engineMark`（压过 `.row > span` 的纵向弹性盒，最宽 45%，引擎名先截断）、`.engineTitle`、`.engineTriggerIcon`；颜色只用既有 token `--text-readable-secondary`                                                    |

### topos-app

| 文件                                                                                         | 改动                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/platform/host/contracts/session-engine-listings.ts`（新）                               | `session.engines.list` 答复的闭合解析：缺字段 / 错型 / 档位全不认识的行整行丢，重复（插件、引擎、引用）只留第一行，多余字段不进界面状态；不是预期形状即空                                                                                 |
| `src/features/models/application/use-session-engine-models.ts`（新）                         | 按连接与工作区取引擎行、记住上次结果、并发去重                                                                                                                                                                                            |
| `src/features/models/ui/ComposerModel.tsx`                                                   | 接上引擎行与来源供应商标（`ProviderLogo` 按 `sourceKind`）；打开菜单时一并刷新；引擎选择下不出思考档摘要；调用方显式给的 `onChange` 优先于作用域的                                                                                        |
| `src/features/conversation/ui/composer/composer-engine.ts`（新）                             | 全部判据：`engineSelectionOfBinding`、`effectiveModelSelection`（绑定恢复）、`composerEngineOf`（带行档位与绑定档位）、`nativeControlsCollapsed`、`composerRouting`、`selectionStartsNewSession`                                          |
| `src/features/conversation/ui/composer/use-composer-model-scope.ts`（新）                    | 输入坞的选择作用域：绑定并进选择、引擎事实按内容定身份、给输入框的「要不要另开会话」口子                                                                                                                                                  |
| `src/features/conversation/ui/composer/composer-model-choice.ts`（新）                       | `modelChooser`（另开或照旧记下）与 `draftTaker`（同步取走草稿、失败放回）                                                                                                                                                                 |
| `src/features/conversation/ui/composer/ComposerDock.tsx`                                     | 用 `useComposerModelScope`；地址带 `engine` 与 `engineHeld`；`composerModelReady`、思考控件、发送都读有效选择；新属性 `onStartWithModel`                                                                                                  |
| `src/features/conversation/ui/composer/AppComposer.tsx`                                      | `addressed` / `collapsed` 改由 `composerRouting` 算；`ComposerFooter` 与模型菜单都按 `collapsed`；模型菜单（两摆）接 `modelChooser`；新属性 `modelSwitch`                                                                                 |
| `src/features/conversation/ui/composer/composer-address.tsx`                                 | `ComposerAddress.engineHeld`；`ComposerEngineFact` 加 `permissionLevels?` / `permission?`（**与 P1-d 逐字相同**）；`addressedOwnerOf` 没有收件人时先看 `engine.owner` 再看 `holder`；`addonVisible` / `annotationsFor` 的入参类型随之放宽 |
| `src/features/conversation/ui/composer/composer-model-readiness.ts`                          | 引擎选择不要求主模型；`composerModelGate` 多一个可选 `collapsed`（缺省同 `addressed`）                                                                                                                                                    |
| `src/app/composition/new-task-with-model.ts`（新）                                           | `openNewTaskWithModel`：新建会话 → 记下选择 → 预填草稿                                                                                                                                                                                    |
| `src/app/composition/workspace-commands.ts`、`use-guarded-navigation.ts`、`AppWorkspace.tsx` | `handleNewWithModel`（经离开确认），接到 `AppComposerDock` 的 `onStartWithModel`                                                                                                                                                          |
| `src/app/composition/app-flows.ts`                                                           | `sendLive` 多一个 `engineRetried` 参数；`resendInNewSession`（T7）                                                                                                                                                                        |

### topos-plugin-contract

`src/session-engine-declaration.ts` 与 `src/index.ts`：三个拒收码常量，**与 P1-b 的提交逐字相同**（同位置同文本），合并应无冲突；只为在本分支上能导入 `SESSION_ENGINE_NEEDS_NEW_SESSION_CODE`。

### 真实入口链

模型菜单挂上 → `session.engines.list` → 引擎行（M01）→ 选中 → `modelChooser`：空会话写任务选择 / 否则 `handleNewWithModel` 另开会话带草稿 → 触发器换引擎图标（M02）→ `ComposerAddress.engine`（`composer.draft.engine` 答给拥有者，附注只带给它）→ 发送 `modelSelection: { kind: 'engine', … }`（`submitTurn` 此时不带 `modelProfileId` / `thinkingValue`）→ 宿主拒以 `NEEDS_NEW_SESSION` 时新会话重发一次。打开已绑定会话 → `presentation.engineBinding` → 选择恢复成那一行、模型与权限控件不收起、`ComposerEngineFact.permission` 交给 P1-d 的四档菜单作起点。

## 2. 与获批初稿逐项对照

| 初稿元素                                   | 实现                                                                                       | 偏差与理由                                                                                                                                             |
| ------------------------------------------ | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S01 来源组头：供应商标 + 来源名            | `renderEngineSourceIcon` → `ProviderLogo(sourceKind)` + `sourceTitle`                      | 无                                                                                                                                                     |
| S01 行：模型名 + 能力小字                  | 同主模型行的写法（有上下文给数字，否则「上下文未知」；支持思考加「· 思考」），都是现有文字 | 无                                                                                                                                                     |
| S01 行右侧引擎图标与名称（M01）            | `data-engine-mark`：品牌图标（亮暗两张按主题切换）+ 引擎名；窄窗下引擎名先截断             | 无                                                                                                                                                     |
| S01 选中勾                                 | 勾在引擎标识左侧                                                                           | 无                                                                                                                                                     |
| S01 组头右侧额度条（Q01）                  | 不做                                                                                       | 属 P2 额度，不在 P1-c                                                                                                                                  |
| S01 搜索、筛选、模型设置                   | 沿用；搜索也匹配来源名与引擎名                                                             | 无                                                                                                                                                     |
| S01/S13 触发器引擎图标（M02）              | 引擎图标替换通用图标                                                                       | 初稿里引擎图标与通用图标并排；approval M02 原文是「身份图标改为选中引擎图标」，按批准文字实现。若要两枚并排，改 `ComposerModel` 触发器 `icon` 一处即可 |
| S13 引擎会话输入区：工作区、权限、模型都在 | 模型优先绑定的会话不收起；权限按钮由 P1-d 换成四档                                         | 无                                                                                                                                                     |
| S13 不显示身份带与执行目录浮层             | 身份带：插件 `IdentityBand` 在绑定带 `engineModel` 时不渲染（§8）。执行目录浮层：未做      | 执行目录是 `popover` 布局，触发钮由平台按 `held` 判据画，插件内藏不掉；要藏须改平台 `held` 判据（排除 `engineHeld`），交 P1-f                          |

## 3. 测试

先写用例、确认变红，再实现。import 一律 `@/`；只断言数据属性、选择身份、调用参数，不断言文案与颜色；夹具只用「示例插件甲 / 乙」「示例引擎甲 / 乙」「示例来源甲」。

| 文件                                                                                    | 条数 | 先红                                                | 覆盖                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------- | ---- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-app/test/features/conversation/ui/composer/p1c-composer-engine.test.ts` | 10   | 整文件红（模块不存在）                              | 绑定恢复、同引擎换行以内存选择为准；引擎事实带行档位与绑定档位、换引擎不沿用；`addressedOwnerOf` 先看引擎再看归属、附注只带给它；收起判据四态；另开会话判据（含空会话归别家）；引擎选择不要求主模型；列表解析收合法行、丢错行与重复、旧宿主为空                                                                                                                                                       |
| `packages/topos-app/test/features/models/ui/p1c-engine-model-menu.test.tsx`             | 9    | 8 红 1 绿（「只有归属没有绑定照旧收起」是回归守卫） | 引擎标识与种子、单独成组不与同名连接组合并、查不到图标不放占位图；选中写 `engine`、不调 `model.select`、触发器换图且 `aria-label` 是行上的引擎名、主模型行不再标选中；键盘方向键到达引擎行并回车选中；绑定会话不收起、按绑定恢复、`composer.draft` 答 `engine` 与 `modelMenu`；空会话选引擎发送带 `engine` 选择；有对话会话选引擎行 → 回调收到选择与草稿、原会话草稿清空且不记选择；没开成 → 草稿放回 |
| `packages/topos-app/test/app/composition/p1c-new-task-with-model.test.tsx`              | 4    | 前两条后写（实现先行），由变异 M5 补证区分力        | 新建、记选择、预填；没建成不记不预填；`NEEDS_NEW_SESSION` 新会话同正文同附注新 `inputId` 重发且不带 `modelProfileId`；只重发一次                                                                                                                                                                                                                                                                      |

### 受影响范围回归

| 范围                                                                                                          | 结果                     |
| ------------------------------------------------------------------------------------------------------------- | ------------------------ |
| topos-app `test/features/conversation` + `test/features/models` + `test/app/composition` + `test/app/routing` | 94 个文件 / 302 条，全绿 |
| topos-app 渲染整个 `App` 的集成用例与 `test/integration` 里引用输入坞的两份                                   | 10 个文件 / 30 条，全绿  |
| topos-ui 全量                                                                                                 | 9 个文件 / 26 条，全绿   |
| topos-plugin-contract 全量                                                                                    | 32 个文件 / 335 条，全绿 |

### 静态检查与门禁

- typecheck（`tsc --noEmit`）：topos-ui、topos-plugin-contract、topos-app 通过（先 `pnpm --filter` 构建了 core / plugin-contract / ui 的 dist）。topos-plugin-automation 的 typecheck 只报 `@topos/plugin-ui-api` dist 缺失（本工作区未构建该包），与本切片无关；它直接用平台 `ComposerModel`、不传引擎行，行为不变。
- ESLint（`--max-warnings=0`，全部改动的 ts/tsx/mjs）通过；Prettier 检查通过。
- 插件边界门禁：`platform-neutral-vocabulary` 只剩基线 1 条（`online-update.rs -> work`），`platform-plugin-ownership` 只剩基线 2 项（`r35-attach-readiness.test.ts` 的 `memory`、`online-update.rs` 的 `work`），与 P1-a 回执一致，**本切片无新增命中**；其余 neutrality 门禁全绿。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS（tier=delta），5 条 info 都是本分支相对主干已有的 control 变更。

## 4. 变异检验

改坏一处 → 跑三份 P1-c 用例 → 记变红条数 → 用 Edit 逐字节还原；还原后按改动前记下的 shasum 校验四个文件全部 OK，三份用例 23 条全绿。

| #   | 改坏哪里                                                                     | 变红 |
| --- | ---------------------------------------------------------------------------- | ---- |
| M1  | `nativeControlsCollapsed` 退回 `holder !== undefined`（plan 指定的核心变异） | 2    |
| M2  | 平台下拉选引擎行写成 `{ kind: 'profile', profileId: ref }`（plan 指定）      | 5    |
| M3  | `effectiveModelSelection` 不读 `engineBinding`（plan 指定）                  | 2    |
| M4  | `selectionStartsNewSession` 不再看「已有对话」                               | 3    |
| M5  | `resendInNewSession` 判码取反（不再对 `NEEDS_NEW_SESSION` 重发）             | 2    |
| M6  | 引擎行不渲染引擎标识                                                         | 1    |

6 处全部被杀死。

## 5. 对宿主与并行切片的假设（已按指挥消息对齐）

- **P1-b**：`session.engines.list({ workspaceId })` → `{ models, failures }`；行字段 `owner、engineId、engineTitle、brandIcon、ref、displayName、sourceId、sourceTitle、sourceKind?、capabilities?{ inputModalities?, thinking? }、ready、permissionLevels`。`failures` 界面不读（不加文字）。`capabilities.contextWindow` 若宿主不给即「上下文未知」。提交 `modelSelection: { kind: 'engine', … }` 时不带 `modelProfileId` / `thinkingValue`（`submitTurn` 既有逻辑）。三个码已逐字搬入本分支契约包。
- **P1-d**：`permission` 由 P1-d 的 `withEnginePermission` 加进提交；本切片不传档位。`ComposerEngineFact` 的两格与 P1-d 逐字相同，本切片负责赋值：`permissionLevels` 来自引擎行（行未列出时不带），`permission` 来自 `engineBinding`（只在选择仍是绑定的那个引擎时带）。`external` 判据已改为「有收件人，或有归属且不是模型优先绑定（`engineBinding.owner === holder`）」。`resendInNewSession` 用 `{ ...payload }` 重发，合并后 `permission` 自动随行。
- **P1-e**：插件需投 `engineBinding`、在模型优先绑定的会话里不渲染身份带与执行目录（S13）。

### 合并提示（与 P1-b / P1-d 同改的文件）

| 文件                                                 | 本切片改动点                                                                                                                                                                                                            | 合并注意                                                                                                                                                                              |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ComposerDock.tsx`                                   | `useComposerAddressState` 多两个入参（`engine`、`engineHeld`）；`useComposerModelScope`；`TaskModelScope value={choice.scope}`；`modelReady` / 思考 / 发送读 `choice.selection`；`modelSwitch`；`onStartWithModel` 属性 | P1-d 用 `useEngineComposerPermission(composerKey, address.engine)` 与 `ComposerAddressScope`、发送里 `withEnginePermission(payload, …)`。两边都保留，`selected` 取 `choice.selection` |
| `composer-address.tsx`                               | `ComposerEngineFact` 两格与 P1-d 逐字相同；另有 `engineHeld`、`AddressFacts`、`addressedOwnerOf` 看 `engine.owner`                                                                                                      | 只有 import 行与两格相同，其余不冲突                                                                                                                                                  |
| `app-flows.ts`                                       | `sendLive` 末参 `engineRetried`、catch 开头调 `resendInNewSession`、新函数、import 契约码                                                                                                                               | P1-d 在同函数里加了 `permission` 透传，位置不同                                                                                                                                       |
| `session-engine-declaration.ts` / `index.ts`（契约） | 与 P1-b 逐字相同                                                                                                                                                                                                        | 应自动合并                                                                                                                                                                            |
| `ComposerFooter.tsx`                                 | **未改**                                                                                                                                                                                                                | —                                                                                                                                                                                     |

## 6. 浏览器用例（由指挥在沙箱外跑）

`tools/p1c-browser.test.mjs` + 夹具 `packages/topos-app/test/p1c-engine-menu.html` / `.fixture.tsx`（真实 app 模型菜单 + 假宿主桥，只答模型设置与引擎列表）。

```
node --test tools/p1c-browser.test.mjs
P1C_BROWSER=webkit node --test tools/p1c-browser.test.mjs
```

矩阵：亮 / 暗 × 430 / 1100 × 普通 / 超长名字，共 8 例。每例：键盘从页首经 Tab（WebKit 为 Alt+Tab）到达触发器、回车打开；页面不横向溢出、菜单不出视口；两组引擎组与一组同名连接组并存；每行引擎标识在行内、不被模型名压住、行内容不溢出、只显示与主题相符的一张图；方向键到达引擎行、回车选中后菜单关闭、触发器换成所选引擎且有可访问名称、只显示一张图。截图与 `results.json` 落在 `P1C_ARTIFACT_DIR`（缺省系统临时目录下 `topos-p1c-<browser>`）。本代理未运行（沙箱内不跑浏览器）。浏览器夹具只算回归辅助，真机验收见 plan §5。

## 7. 已知口子

- 执行目录浮层的触发钮在引擎会话里仍会显示（§2 末行），交 P1-f：平台 `addonVisible` 的 `held` 分支加 `address.engineHeld !== true` 即可，但改的是公开可见性语义，需在 P1-f 评审。
- `ready: false` 的引擎行可选中、发送不禁用：恢复行与发送阻断属 P1-f / D9。
- 引擎行列表缓存只在内存（按连接与工作区），宿主重启后首次打开旧会话，触发器在列表回来之前显示占位文字「选择模型」，回来后换成该行。
- `openNewTaskWithModel` 与 `resendInNewSession` 的用例是实现后补写的，区分力由变异 M5 与 M4 佐证。

## 8. 合并 `codex-ux6-engine`（P1-b、P1-d、P1-e、P3-A、P3-B）

- 唯一冲突 `ComposerDock.tsx`：两边都保留。地址取本切片的 `useComposerAddressState(…, choice.engine, choice.engineHeld)`，再接 P1-d 的 `useEngineComposerPermission(composerKey, address.engine)` 与 `ComposerAddressScope`；发送的选择取 `choice.selection`，档位由 `withEnginePermission` 带上。契约包三个拒收码各只定义、导出一次。
- 插件补一处（S13 身份带）：`packages/topos-plugin-external-agent/src/surface/entries/identity.tsx` 在绑定带 `engineModel` 时返回空，`surface/model/types.ts` 的 `ExternalBinding` 加可选 `engineModel`；用例 `test/surface/p1c-identity-band.test.tsx` 2 条（先红 1 条，固定执行会话照旧显示为守卫）。
- 合并后验证：app conversation / models / composition / routing + 整 App 集成 + P1-d 用例 103 个文件 / 355 条全绿；host `p1b-session-engines` 14 条、插件 surface + engine（含 P1-e、P0-A）与 p1e/p0a 用例全绿；contract 335 条全绿；app / ui / contract typecheck 通过；改动文件 ESLint 与 Prettier 通过；插件边界门禁只剩基线 3 项；`sumi run check` PASS。插件包 `tsc` 有 1 条 `test/engine/p1e-engine-session.test.ts` 缺 `askPermission` 的错，在合并源 `codex-ux6-engine` 上同样存在，非本切片引入。
