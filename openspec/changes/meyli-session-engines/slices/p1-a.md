# P1-a 回执：整会话执行引擎的中性契约

2026-12-01 · 实现代理 · 依据 `slices/p1-plan.md` §2.1（1）（3）（6）（7）、§2.3、§4 P1-a 行、`specs/engine/boundary.md`（含「P1/P2 取舍」）、`slices/p0c.md`（core 次版本已到 7）。未提交。路径一律相对仓库根。

只做契约，不做宿主行为（P1-b）、下拉（P1-c）、权限档（P1-d）、插件（P1-e）。没有新增任何用户可见文字或界面元素。

## 0. 版本号（合并对齐用）

| 面              | 常量 / 位置                                                                                          | 旧值 | 新值               |
| --------------- | ---------------------------------------------------------------------------------------------------- | ---- | ------------------ |
| core 协议次版本 | `packages/topos-core/src/protocol/version.ts` 的 `PROTOCOL_MINOR_VERSION`（附变更史第 8 条）         | 7    | **8**              |
| core 次版本断言 | `packages/topos-core/test/protocol/increments.test.ts`（写死数字的唯一一处，补注释第 8 条）          | 7    | **8**              |
| 插件清单协议    | `packages/topos-plugin-contract/src/session-engine-declaration.ts` 的 `SESSION_ENGINES_MIN_PROTOCOL` | —    | **1.13**（新常量） |

**与 P3-A 的冲突点**：P3-A 也会把 core 次版本从 7 往上抬。两边合并时只有上面两处会冲突：`version.ts` 的常量与变更史、`increments.test.ts` 的 `toBe(...)` 与注释。按合入先后各取 8、9，变更史两条都保留，别的地方都不写死这个数字。插件清单协议的 1.13 是新常量，`manifest.ts` 里原有的门槛（1.8 / 1.9 / 1.10 / 1.12）都没动。

## 1. 改动

全部是平台包，用中性夹具。没有出现插件标识、品牌名或领域词，也没有按插件分支。

| 包                    | 文件                                                         | 改动                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --------------------- | ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| topos-plugin-contract | `src/session-engine-declaration.ts`（新）                    | `SESSION_ENGINE_PERMISSIONS`（四档：`read-only` / `ask-outside` / `native-auto` / `full`）。`SESSION_ENGINES_MIN_PROTOCOL = 1.13`。`parseSessionEngineDeclarations`：拒收未知字段；id 用与品牌图标同一条文法；title 非空且 ≤160；`brandIcon` 必须是本清单 `brandIcons` 里的种子；`models` 必须已在本清单 `controls` 登记；`permissionLevels` 非空、不重复、只能取四档；id 不重复。`assertSessionEnginesProtocol`：用了新键却声称低于 1.13 的清单当场拒收。闭合解析器 `sessionEngineSelectionOf`（三格：engineId / ref / permission）和 `sessionEngineBindingOf`（再加 owner / label 两格）：多余字段丢弃，`ref` ≤1024 |
| topos-plugin-contract | `src/types.ts`                                               | 新增 `SessionEnginePermission`、`PluginSessionEngineDeclaration`、`PluginSessionEngineSelection`、`PluginSessionEngineBinding`。`PluginContributionDeclarations.sessionEngines?`、`PluginSessionPresentation.engineBinding?`                                                                                                                                                                                                                                                                                                                                                                                          |
| topos-plugin-contract | `src/manifest.ts`                                            | `CONTRIBUTION_KEYS` 加入 `sessionEngines`。`contributionsOf` 把已解析的 `brandIcons` 和 `controls` 交给引擎声明做交叉校验，`brandIcons` 只解析一次。`parseToposPluginManifest` 调 `assertSessionEnginesProtocol`                                                                                                                                                                                                                                                                                                                                                                                                      |
| topos-plugin-contract | `src/index.ts`                                               | 导出上面的常量、解析器和类型                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| topos-plugin-node-api | `src/session-input.ts`                                       | `PluginSessionInput.engine?: PluginSessionEngineSelection`（注释写明只交给声明该引擎的插件，`ref` 原样交回）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| topos-plugin-runtime  | `src/session-projections.ts`                                 | `withEngineOwner`：投影里的 `engineBinding` 由平台用投影来源的插件 id 补上 `owner`，插件自报的 owner 会被覆盖。结构无效时整份拒收（`INVALID_SESSION_PROJECTION`）。字段单一归属规则不变，两家都投就报 `DUPLICATE_SESSION_PROJECTION`                                                                                                                                                                                                                                                                                                                                                                                  |
| topos-app             | `src/platform/host/contracts/session-presentation.ts`        | 控制面闭合解析 `engineBinding`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| topos-app             | `src/features/conversation/ui/composer/composer-address.tsx` | `ComposerAddress.engine?: ComposerEngineFact { owner; engineId; ref }`。`draftAnswerOf` 的答复多一格 `engine: { engineId, ref } \| null`，只答给 owner                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| topos-core            | `src/protocol/version.ts`                                    | 次版本 7 → 8（见 §0）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

宿主（`topos-host/src/plugin-session-presentation.ts`）对投影本来就是原样透传，所以没改。下面这条链已经接通：插件投影 → 运行时补 owner → 宿主透传 → 界面控制面解析 → 界面状态里的 `presentation.engineBinding`。

## 2. 没有插件声明时行为不变（中性夹具举证）

- 清单：不写 `sessionEngines` 时，解析结果里没有这个键；不用新键的 1.12 清单照常解析（`p1a-session-engine.test.ts`）。随仓插件的清单一个都没改。
- 会话展示：没有插件投 `engineBinding` 时，物化结果里没有这一格（`p1a-session-engine-binding.test.ts`）。
- 输入框草稿答复：没有引擎选择时 `engine` 恒为 `null`，其余三格（`addressed` / `recipient` / `modelMenu`）与改动前全等（`p1a-session-engine-contract.test.ts`）。旧插件的界面（例如 `surface/shared/composer.ts` 的 `draftOf`）只挑自己认识的字段读，所以多出来的这一格不影响它；`p0a-grant-recovery` 17 条全绿可以佐证。
- 平台没有任何代码路径给 `ComposerAddress.engine` 赋值，这件事留给 P1-c。所以界面行为一字不变。

## 3. 测试

先写用例、确认变红，再实现。import 一律用 `@/`，不断言文案。

| 包                    | 文件                                                       | 条数 | 先红                       | 覆盖                                                                                                                                                                                                                                                                                                        |
| --------------------- | ---------------------------------------------------------- | ---- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| topos-plugin-contract | `test/p1a-session-engine.test.ts`                          | 32   | 32（导出不存在，整文件红） | 合法声明物化并冻结；没写声明时没有这个键；四档全收。以下各自拒收：种子不在 brandIcons、清单根本没有 brandIcons、models 未登记、档位越界 / 为空 / 重复、id 文法、title 为空、多余字段、不是对象、不是数组、id 重复。旧版本兼容：1.12 / 1.9 用新键拒收，1.12 不用新键照常，2.0 收。绑定和选择的闭合解析与拒收 |
| topos-plugin-runtime  | `test/p1a-session-engine-binding.test.ts`                  | 5    | 3                          | owner 由平台补上并覆盖插件自报的值；甲投执行者、乙投绑定时各归其主；两家都投时报重复；结构无效时整份拒收；没人投时没有这一格。（报重复和「没人投」这两条在实现前就是绿的，是防回归的守卫）                                                                                                                  |
| topos-app             | `test/app/composition/p1a-session-engine-contract.test.ts` | 4    | 3                          | 控制面收合法绑定、拒无效绑定；`composer.draft.engine` 只答给 owner；没有选择时为 null，其余格不变                                                                                                                                                                                                           |
| topos-core            | `test/protocol/increments.test.ts`（改）                   | —    | 1                          | 次版本 8                                                                                                                                                                                                                                                                                                    |

### 受影响范围回归（实现后、变异还原后各跑一遍）

| 范围                                                                                                                           | 结果                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| topos-plugin-contract 全量                                                                                                     | 32 个文件 / 335 条，全绿                                                                                                                                                                                 |
| topos-plugin-runtime 全量                                                                                                      | 61 个文件 / 469 条，全绿                                                                                                                                                                                 |
| topos-plugin-node-api 全量                                                                                                     | 91 条全绿。第一次跑时 PTY 的「ready 后真实 abort」那条红过一次，重跑就绿了。本包只改了一个类型字段，和它无关                                                                                             |
| topos-core `test/protocol`                                                                                                     | 23 个文件 / 350 条，全绿                                                                                                                                                                                 |
| topos-app `test/app/composition` + `test/app/routing`                                                                          | 150 条全绿                                                                                                                                                                                               |
| topos-host `plugin-session-presentation.test.ts`                                                                               | 2 条全绿                                                                                                                                                                                                 |
| topos-plugin-external-agent `test/surface/p0a-grant-recovery.test.tsx`（消费 `composer.draft`）                                | 17 条全绿                                                                                                                                                                                                |
| topos-plugin-acceptance `session-holder-gate` / `session-input` / `session-present` / `external-plugin-lifecycle` 四条接线用例 | 全绿                                                                                                                                                                                                     |
| topos-plugin-acceptance `declared-internals-wire` 等依赖发行目录的用例                                                         | 红，报 `PLUGIN_LOAD_FAILED`（临时发行目录里的插件包 url 加载失败）。我没有跑全仓 build 与 prepare-bundle，所以只能说这些红与本切片无关的可能性大，没有在完整构建后复跑确认。合并前由指挥在完整构建后复跑 |

### 静态检查与门禁

- typecheck（`tsc --noEmit`）：core、plugin-contract、plugin-node-api、plugin-runtime、app、host、plugin-external-agent 全部通过。下游类型检查读的是 dist，所以先用 `pnpm --filter` 重新构建了 contract / core / node-api / runtime 的 dist（dist 是忽略文件）。
- ESLint（`--max-warnings=0`，覆盖全部改动文件）通过；Prettier 检查通过。
- 插件边界门禁：`platform-neutral-vocabulary` 只剩基线那 1 条（`online-update.rs -> work`）；`platform-plugin-ownership` 只剩基线那两项（`r35-attach-readiness.test.ts` 的 `memory`、`online-update.rs` 的 `work`）。**本切片没有新增命中。**
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS（tier=delta）。5 条 info 都是本分支相对主干已有的 control 变更，不是本切片引入的。

## 4. 变异检验

每处都是改坏一处 → 跑本包用例 → 记录变红条数 → 用 Edit 逐字节还原。还原后用改动前记下的 shasum 校验四个文件，全部 OK。

| #   | 改坏哪里                                                                 | 变红                                                      |
| --- | ------------------------------------------------------------------------ | --------------------------------------------------------- |
| M1  | `manifest.ts` 去掉 `assertSessionEnginesProtocol` 调用（去掉 1.13 门槛） | contract 1 条（协议低于 1.13 拒收）                       |
| M2  | `session-engine-declaration.ts` 的 brandIcon 交叉校验恒不成立            | contract 2 条（种子不在 brandIcons；清单没有 brandIcons） |
| M3  | `session-projections.ts` 改为信任插件自报的 owner（展开顺序对调）        | runtime 1 条（owner 被覆盖）                              |
| M4  | `composer-address.tsx` 的 `draftAnswerOf` 去掉 owner 过滤                | app 1 条（别家读不到）                                    |

4 处全部被杀死。

## 5. 新增导出的调用者

| 导出                                                                      | 本切片内的调用者                                                                | 后续消费切片                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `parseSessionEngineDeclarations` / `assertSessionEnginesProtocol`（内部） | `parseToposPluginManifest`（所有清单解析都经过它）                              | P1-b：`session.engines.list` 遍历 `declares.sessionEngines`。P1-e：插件清单声明              |
| `SESSION_ENGINES_MIN_PROTOCOL`                                            | 解析门槛与契约用例                                                              | P1-e 清单升到 1.13                                                                           |
| `SESSION_ENGINE_PERMISSIONS` / `SessionEnginePermission`                  | 声明与选择的解析                                                                | P1-b 校验 `permission`；P1-d 四档菜单                                                        |
| `sessionEngineBindingOf`                                                  | 运行时物化（`session-projections.ts`）、界面控制面（`session-presentation.ts`） | P1-c 读 `engineBinding`，用它恢复下拉，并据它判断输入区是否收起。P1-e 投影                   |
| `sessionEngineSelectionOf`                                                | **只有契约用例**                                                                | P1-b：宿主组装 `PluginSessionInput.engine` 时用它校验 `modelSelection.kind = 'engine'`       |
| `PluginSessionInput.engine`（类型）                                       | 无（纯类型）                                                                    | P1-b 宿主填写；P1-e 插件 `claim` 读取                                                        |
| `ComposerAddress.engine` / `draftAnswerOf().engine`                       | `draftAnswerOf`，经 `plugin-composer-port.ts` 接到承载请求 `composer.draft`     | P1-c 由下拉选择或 `engineBinding` 给 `address.engine` 赋值；P1-f 插件恢复行读 `draft.engine` |

## 6. 已知口子

- `sessionEngineSelectionOf` 和 `PluginSessionInput.engine` 在本切片没有生产调用者，要到 P1-b 才接上。合入时若评审要求「新增代码必须有调用者」，就要把它们和 P1-b 一起合，或者明确接受这里只有契约层用例。
- `ComposerAddress.engine` 在 P1-c 之前没有赋值方，所以界面上恒为空。这是为了满足「没有插件声明时行为不变」而有意为之。
- `addressedOwnerOf` 还没考虑 `engine.owner`（方案 §2.1（7）里的这一项归 P1-c）。所以在 P1-c 之前，对引擎拥有者来说 `draft.addressed` 只看收件人和会话归属。
- 插件验收包里依赖发行目录的接线用例，在本工作区报 `PLUGIN_LOAD_FAILED`。没有在完整构建后复跑，见 §3。
