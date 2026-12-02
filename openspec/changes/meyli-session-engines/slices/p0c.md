# P0-C 回执：执行者身份的稳定引用与会话头引擎身份（H01）

2026-12-01 · 实现代理 · 依据 `slices/p0c-diagnosis.md`、`specs/engine/boundary.md`（末条「P0-C 执行者身份」为用户裁决）、`approval.md`（H01 已批准）、`assets/s13-header-option-v3-*.png`。未提交。路径一律相对仓库根。

## 0. 用户裁决怎么落的

| 裁决 | 落点                                                                                                                                                                                                                                                 |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1   | 平台判据只有一处 `personaIdentityOf`：会话带 `executor` 时人设身份让位。会话头不再画人设栏和设置入口；工作栏不再隐藏任务工具；检查器走普通档；会话身份上下文为空，所以输入框占位语回到现有通用文字，宿主回合头像回到产品头像。**没有新增任何文字。** |
| D2   | `sessionExecutorOf` 先取本会话最近一次实际执行的任务快照（名字 + 提供方）；只有还没有任何执行事实时，才按绑定档案的当前配置给出。                                                                                                                    |
| D3   | 任务列表（清单卡与活动面板）的执行者标签取 `performer.label`，也就是派发时快照里的档案名，不加图标。色调仍随派发键。旧项没有 `performer`，维持原来的通用标签。                                                                                       |
| D4   | 会话头图标用 `BrandIcon`，`fallback={null}`：种子查不到就只显示名字，不放占位图标。                                                                                                                                                                  |
| D5   | 不区分同名档案。引用已经分开（`performer.ref` = 档案 id），界面上同名照样同名。                                                                                                                                                                      |

## 1. 改动

### 平台（中性，不出现插件词，不按插件分支）

| 包                    | 文件                                                                          | 改动                                                                                                                                                                                             |
| --------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| topos-plugin-contract | `src/types.ts`、`src/session-presentation-parser.ts`、`src/index.ts`          | 新增 `PluginSessionExecutor { name; brand? }` 与 `PluginSessionPresentation.executor`；闭合解析 `sessionExecutorOf`：名字非空且不超过 160 字，种子非空且不超过 128 字，多余字段丢弃              |
| topos-plugin-runtime  | `src/session-projections.ts`                                                  | 投影带了无效的 `executor` 时，整份拒收（`INVALID_SESSION_PROJECTION`）。字段单一归属规则不变，所以 `identity` 与 `executor` 可以分属两个贡献方（E5 的反面）                                      |
| topos-core            | `src/protocol/version.ts`、`test/protocol/increments.test.ts`                 | 协议次版本从 6 抬到 7（会话执行者身份、线上视图的执行者展示身份）。主版本不动                                                                                                                    |
| topos-app             | `src/platform/host/contracts/session-presentation.ts`                         | 控制面解析 `executor`                                                                                                                                                                            |
| topos-app             | `src/app/composition/session-persona.ts`（新）                                | `personaIdentityOf`：D1 的唯一判据                                                                                                                                                               |
| topos-app             | `WorkspaceHeader.tsx`、`inspector-visibility.ts`、`ConversationWorkspace.tsx` | 三处都改为从 `personaIdentityOf` 取人设身份。会话头的身份栏抽成 `sessionLeading`：有执行者就画执行者，否则维持原样                                                                               |
| topos-app             | `SessionExecutorHeader.tsx`（新）、`session-identity-header.module.css`       | 执行者身份栏：品牌图标 + 名字，不可点，没有设置入口；超长名字截断加省略号；文字用 `--text-readable-secondary` token，没有颜色字面量。挂 `data-session-executor` 与 `data-session-executor-brand` |
| topos-app             | `SessionIdentityHeader.tsx`                                                   | 人设身份按钮补 `data-session-identity`，供用例区分两种身份栏                                                                                                                                     |

`executorIcon` 保留，侧栏仍用它。它和 `executor` 现在来自同一个来源函数（同一次 `sessionExecutorOf` 结果），不会分叉。

### work 插件（`@topos/plugin-work`）

| 文件                                           | 改动                                                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `src/types.ts`、`src/index.ts`                 | `ExtensionAssignee.performer?: WorkPerformer { ref; label }`。注释写明它不是并发键。**`gates.ts` 一个字没动** |
| `src/wire/view.ts`、`src/publish.ts`           | 线上视图新增 `performer`；任一格为空就不写                                                                    |
| `src/wire/sync.ts`                             | `sameWorkItemView` 比较 `performer.ref` 与 `performer.label`                                                  |
| `src/display-labels.ts`、`src/presentation.ts` | `assigneeTagOf` 改为接收线上视图：有 `performer.label` 就用它，色调仍随派发键                                 |
| `test/wire/work-events.test.ts`                | 字段覆盖面自检补上 `performer`（不补的话自检会红）                                                            |

`src/view.ts`（给模型看的视图）没改，与诊断 §5.1 的建议一致：P0 不改注入正文和幂等指纹。

### 外部运行插件（`@topos/plugin-external-agent`）

| 文件                                                     | 改动                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/work-execution.ts`                                  | `externalWorkAssignee(task, instructionId)` 从 `task.profile` 快照填 `performer`，不读当前配置。<br>识别改为「用该项自己的 `performer` 重建后全等比较」：新旧两种形状都认；`performer` 结构不合法、多出 `ref` 或多出参数的，都拒认。<br>新增 `externalConditionAssignee`：条件写以落盘信封为准 |
| `src/task-work.ts`                                       | 开始（`ifAssignee` 取 `attempt`）和结算（取 `current`）都改用落盘信封。只有该项已改派给别的指令时才退回现拼，让条件写照常失配、保留新负责人。这样修掉了 E3 的「旧项被静默卡死」。建项时写入新信封                                                                                              |
| `src/node/session-input/session-source.ts`、`index.ts`   | `sessionProviderOf` 改为 `sessionExecutorOf`，返回 `{ name, provider }`，按 D2 排序。投影新增 `executor: { name, brand: provider }`。变更通知在名字或提供方变化时都触发                                                                                                                        |
| `src/conversation-messaging.ts`、`src/session-events.ts` | 旁路一：消息工具发布的载荷带 `product`，重放的发言者据此带品牌种子                                                                                                                                                                                                                             |
| `src/task-execution.ts`、`src/session-events.ts`         | 旁路二：收件箱载荷带 `agentProduct`，结果重放的发言者据此带品牌种子。旧事件没有这一项时只带名字                                                                                                                                                                                                |

**依赖**：外部运行插件本来就必需 work 插件。`performer` 只是公开类型上的增量，没有新增依赖，也不走 `peers`。

## 2. 与获批初稿（S13 v3）逐项对照

| 初稿元素                                          | 实现                                                                                                                                                                                           |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 会话头左侧：引擎图标 + 名称，次要色，没有设置按钮 | `SessionExecutorHeader`：`BrandIcon` 20px + 名字，`--text-readable-secondary`，没有设置入口                                                                                                    |
| 回复头像：引擎图标                                | 实时和恢复帧原本就带品牌种子（`TurnFace` 未改）。两条旁路补上种子后，重放出来的段头也是同一张脸                                                                                                |
| 头部右侧：检查器开关保留                          | 不变；人设会话里被隐藏的任务工具和浮层动作，在引擎会话里重新出现（D1）                                                                                                                         |
| 输入框占位「继续聊一聊…」                         | 引擎会话的会话身份上下文为空，占位语走现有通用文字。没有新增文字                                                                                                                               |
| 亮暗两档                                          | 品牌图标有暗色档时按主题二选一（`brand-icon.module.css`）。插件清单里的 `darkSrc` 现在经种子解析能到会话头（诊断 §2.3 第 1 条「丢深色档」在会话头这一路已解决；侧栏仍走 `executorIcon`，单图） |
| 窄窗                                              | 名字 `min-width: 0` 加省略号截断，栏 `max-width: 100%`。浏览器用例覆盖 430 宽和超长名字（见 §4，未运行）                                                                                       |
| 种子查不到                                        | 只显示名字（D4）。初稿没有画这一态，这是用户裁决新增的状态                                                                                                                                     |

**偏离**：没有。初稿里任务列表不在画面内，D3 的标签是文字替换，没有新元素。

## 3. 测试与证据

### 新增用例（都先红后绿）

| 包                          | 文件                                                 | 条数 | 先红            | 覆盖                                                                                                                                                                                                                             |
| --------------------------- | ---------------------------------------------------- | ---- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| topos-plugin-work           | `test/p0c-performer.test.ts`                         | 6    | 3               | E2 的反面：同一展示身份、没有并发键的两项可以同时进行中；`performer` 上线、空串不写、只改它也是变化；清单卡和活动面板的标签取自它，没有它时维持原档                                                                              |
| topos-plugin-external-agent | `test/p0c-executor-identity.test.ts`                 | 15   | 10              | E1：同名档案的指令项各带自己的 ref。快照：派发后编辑档案，身份不变。新旧形状识别和拒认。E3：旧项开始、三种结算都走到终态，改派后保留新负责人。E4：D2 的快照优先、未执行时按绑定、投影 `executor`。两条旁路带种子，旧事件只带名字 |
| topos-plugin-contract       | `test/p0c-session-executor.test.ts`                  | 12   | 12              | `sessionExecutorOf` 的接收与拒收                                                                                                                                                                                                 |
| topos-plugin-runtime        | `test/p0c-session-executor.test.ts`                  | 3    | 1               | 示例插件甲投 `identity`、乙投 `executor` 可以合并；乙也投 `identity` 时仍报重复；执行者无效时整份拒收                                                                                                                            |
| topos-app                   | `test/app/composition/p0c-session-executor.test.tsx` | 6    | 6（模块不存在） | 解析；`personaIdentityOf` 和检查器档；会话头按种子取图、人设栏不出现；种子查不到时没有图形；人设附属行为切换（浮层动作重新出现）；没有执行者时维持现状                                                                           |

先红时，外部插件那 5 条已经是绿的：旧项三种结算、拒认非法形状、旧事件。它们是回归守卫，靠 §4 的 M2 和 M7 证明有区分力。

### 按新行为改了期望的旧用例

1. `test/node/session-input/r29-session-source.test.ts`
   - 「固定绑定优先于最近任务」改名为「没有执行事实时由固定绑定给出来源」，断言不变（该用例里没有任务）。理由：D2 把优先级改成了实际执行快照优先。
   - 本地辅助函数从 `sessionExecutorOf` 取 `provider`。
   - 投影夹具从 `sessionProvider` 改为 `sessionExecutor`。
2. `test/node/session-input/session-input.test.ts`：固定引擎会话的投影由 `{ reusable: false }` 改为断言 `reusable: false` 加 `executor.brand`，并核对键集合正好是这两项。理由：绑定会话现在投出执行者身份。
3. `task-work.test.ts`、`task-manager.test.ts`、`task-lifecycle.test.ts`：`externalWorkAssignee(task.id, …)` 改为 `externalWorkAssignee(task, …)`，只换了签名，期望不变。

### 运行结果（本机）

| 范围                                                                             | 结果                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| topos-plugin-work 整包                                                           | 50 个文件，660 条通过                                                                                                                                                                                                                                             |
| topos-plugin-external-agent 整包                                                 | 130 个文件通过、1 个跳过；687 条通过、3 条跳过（含另一代理的 P0-B 用例）                                                                                                                                                                                          |
| topos-plugin-contract 整包                                                       | 303 条通过                                                                                                                                                                                                                                                        |
| topos-plugin-runtime 整包                                                        | 464 条通过                                                                                                                                                                                                                                                        |
| topos-core `test/protocol`                                                       | 350 条通过                                                                                                                                                                                                                                                        |
| topos-app `test/app/composition`、`test/app/shell`、`test/features/conversation` | 212 条通过（含 `test/platform` 那次为 224 条）                                                                                                                                                                                                                    |
| `tsc --noEmit`                                                                   | topos-core、plugin-contract、plugin-work、plugin-runtime、plugin-external-agent、topos-app、topos-host、plugin-team、plugin-subagent 全部无错（先构建了 core、contract、work、runtime）。plugin-workflow 报 `@topos/plugin-subagent` 未构建，基线就有，与本次无关 |
| 改动文件的 eslint                                                                | 无错                                                                                                                                                                                                                                                              |
| 改动文件的 prettier                                                              | 无差异                                                                                                                                                                                                                                                            |

### 插件边界门禁（`@topos/plugin-acceptance`）

- `platform-neutral-vocabulary` 红 1 条：命中 `packages/topos-desktop/src-tauri/src/online-update.rs`。
- `platform-plugin-ownership` 红 1 条：命中 `packages/topos-host/test/r35-attach-readiness.test.ts` 和同一个 `online-update.rs`。
- 这几个文件都不在本次改动里，与 P0-A 回执记录的基线红完全相同。本次平台改动没有新命中。

## 4. 变异检验（逐字节还原，还原后各包整包重跑全绿，`git diff` 核对）

| #   | 变异                                                                | 变红                                           |
| --- | ------------------------------------------------------------------- | ---------------------------------------------- |
| M1  | `wire/sync.ts` 删掉 `performer` 两行比较                            | 2 条（字段覆盖面自检、只改展示身份）           |
| M2  | `task-work.ts` 结算的 `ifAssignee` 改回现拼 `externalWorkAssignee`  | 3 条（E3 旧项 completed / failed / cancelled） |
| M3  | `task-work.ts` 开始的 `ifAssignee` 改回现拼                         | 1 条（E3 旧项开始执行）                        |
| M4  | `session-events.ts` 发言者丢掉 `product`                            | 2 条（两条旁路）                               |
| M5  | `session-source.ts` 有绑定时不取执行快照（回到「当前配置优先」）    | 2 条（E4 编辑后漂移、绑定档案被删后仍有来源）  |
| M6  | `session-persona.ts` 忽略 `executor`（人设不让位）                  | 2 条（唯一判据、浮层动作切换）                 |
| M7  | `work-execution.ts` 识别时不带 `performer` 重建（回到旧的全等比较） | 125 条（所有新派发的项都被拒认）               |

**没做成的一处**：诊断 §6 建议的「`gates.ts` 的 `assigneeRefOf` 改读 `performer.ref`」。这一处编辑被权限分类器拦下，理由是「`gates.ts` 不动」。

- 闸门层面「展示身份不参与并发」只有 E2 反面那条用例在守，没有用变异证明它的区分力。
- 按代码推断：那个变异会让两项都带 `p-1` 的第二项被拒为 `layer-busy`，用例的第二个 `ok` 断言会变红。这只是推断，未运行。

## 5. 未覆盖的风险

1. **浏览器用例未运行**：`tools/p0c-browser.test.mjs` 已写好，覆盖亮暗 × 430/1100 宽 × 有图标/无图标 × 正常/超长名字。检查项：
   - 不溢出，不压住检查器开关；
   - 人设栏不出现，执行者栏不可聚焦；
   - 亮暗各只显示一张图；
   - 键盘能到达检查器开关并触发（WebKit 用 Alt+Tab）。
2. **桌面真机未验证**：真实会话头、重启恢复后会话头与任务列表是否一致（P0-D 合并验收）。
3. **人设会话里用过一次 @ 派发**：那条会话的最近执行事实来自外部任务，会话头会换成引擎身份，人设附属行为一并让位。按 D1 字面就是如此，但用户可能没预想到这一态。P1 去掉 @ 入口后，这一态只会出现在存量会话里。
4. **团队成员任务**：外部插件为成员任务建的指令项也带 `performer`，所以这些指令项的标签显示档案名，而团队面板（读 `assigneeRef`）显示成员名，两者可能同屏出现。诊断 §7 已列出，需 P0-D 截图核对。
5. **同一个 `profile.id` 删除后再建**：`ref` 会相同。展示靠快照里的 `label`，不会出错；以后若有消费者按 `ref` 归组，会混在一起。本次没有按 `ref` 归组的消费者。
6. **升级前的旧项**：没有 `performer`，继续显示通用标签，不回填。旧的消息与结果事件没有种子，重放时回到终端图标。
7. **旧客户端**：收到 v2.7 的帧，按「次版本不同则接受」忽略新字段，只有协议用例证据，没有跨版本实测。
8. **BDD 受影响场景未跑**（`pnpm test:bdd:affected`）。
9. **两份执行者事实来源**：`executorIcon`（侧栏，单图，无深色档）与 `executor`（会话头）现在同源，但仍是两个字段。侧栏改用 `executor.brand` 不在本次范围内。

## 6. 需要指挥在沙箱外运行的命令

```sh
node --test tools/p0c-browser.test.mjs                      # Chromium
P0C_BROWSER=webkit node --test tools/p0c-browser.test.mjs   # WebKit（键盘用 Alt+Tab）
pnpm test:bdd:affected
pnpm verify:affected
```

- 产物在 `$TMPDIR/topos-p0c-<browser>/`：截图和 `results.json`。
- 夹具是 `packages/topos-app/test/p0c-executor-header.{html,fixture.tsx}`：真实 `WorkspaceHeader`，配中性样本和自绘示例图标。
- 真机验收在桌面端走一遍：选择档案 → 派发 → 任务列表标签 → 会话头 → 编辑档案 → 重启恢复。核对会话头和段头都停在实际执行时的那一位。
