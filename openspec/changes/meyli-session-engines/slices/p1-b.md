# P1-b 回执：整会话执行引擎的宿主落点

2026-12-01 · 实现代理 · 依据 `slices/p1-plan.md` §2.1（2）（3）（4）（5）、§4 P1-b 行、`slices/p1-a.md`（消费点）、`slices/p1-0.md` §3（空会话判据红用例清单）、`specs/engine/boundary.md`「P1/P2 取舍」。未提交。路径一律相对仓库根。

只做宿主：列表 RPC、提交的引擎选择与档位、指定认领者、失败即拒、空会话判据与单一归属事实。不做下拉（P1-c）、权限菜单（P1-d）、插件（P1-e）。没有新增任何用户可见文字或界面元素：新错误只回码与插件标识（与既有「归属插件缺席」同一做法），参数类错误沿用既有文字「模型选择类型无效，请重新选择。」「模型选择参数冲突，请重新选择。」。

## 1. 改动

全部是平台包，夹具中性（示例插件甲 / 乙、示例引擎甲 / 乙）。没有插件标识、品牌名或领域词，没有按插件分支。

| 包                    | 文件                                | 改动                                                                                                                                                                                                                                                                                                                       |
| --------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| topos-plugin-contract | `src/session-engine-declaration.ts` | 三个稳定错误码常量：`SESSION_ENGINE_UNCLAIMED_CODE`、`SESSION_ENGINE_NEEDS_NEW_SESSION_CODE`、`SESSION_ENGINE_PERMISSION_UNAVAILABLE_CODE`（宿主与界面共用一份）                                                                                                                                                           |
| topos-plugin-contract | `src/index.ts`                      | 导出上面三个常量                                                                                                                                                                                                                                                                                                           |
| topos-plugin-runtime  | `src/session-inputs.ts`             | `SessionInputClaimRequest.input.engine?: { owner; selection }`；`inputFor` 只在被问者是 `owner` 时把 `selection` 作为 `PluginSessionInput.engine` 交出（P1-a 的类型字段由此有了生产填写方）。`heldBy` 注释扩为「归属事实或本句点名的拥有者」                                                                               |
| topos-host            | `src/session-engines.ts`（新）      | `listSessionEngines`（`session.engines.list`）；`submittedEngineOf`（用 `sessionEngineSelectionOf` 与声明的 `permissionLevels` 校验）；`engineUnclaimed` / `engineNeedsNewSession`；`engineIdentityOf`（幂等合并判「同一个选择」）                                                                                         |
| topos-host            | `src/session-submit-rpc.ts`         | `modelSelection.kind` 增 `engine`；与 `modelProfileId / thinkingValue` 互斥（沿用既有冲突判据）；引擎选择不解析主模型档案、不借 `sandboxMode`，交给 `host.submit` 的第 12 个位置参数                                                                                                                                       |
| topos-host            | `src/input-idempotency.ts`          | `SubmitInputArgs` 末尾加 `engine?`；写进 `QueuedInput.engine`；幂等合并的身份用 `modelGroupId ?? engineIdentityOf(engine)`                                                                                                                                                                                                 |
| topos-host            | `src/types.ts`                      | `SubmittedEngine`；`QueuedInput.engine?`（随平台队列保留，放行时仍只问拥有者）。公开队列快照是白名单（`run-queue.ts` 的 `publicQueueItems`），这一格不出宿主                                                                                                                                                               |
| topos-host            | `src/session-input-claim.ts`        | ①`assertEngineTarget`：归属不转让与空会话判据（见 §2）；拥有者不在场即 `SESSION_ENGINE_UNCLAIMED`。②只问拥有者（`heldBy = holder ?? engine.owner`）。③`assertUnheld`：带引擎选择没人认领即拒——**修掉了原来「无归属、无人认领 → `return false` 交主模型」对引擎选择的静默回落**。④`holdSession`：归属事实写前重读，只留一条 |
| topos-host            | `src/control.ts`                    | 登记 `session.engines.list`                                                                                                                                                                                                                                                                                                |

`session.engines.list` 不在插件激活闸的白名单里（`plugin-activation-gate.ts`），激活期间会等激活结束——它的答案依赖插件，按闸的规矩本就不该提前放行。

## 2. 按推荐执行的取舍（用户已授权「全部按推荐推进」）

| #   | 取舍                                                                                                                                                                                                                                                                                                                                         | 理由                                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| T1  | **「已有对话的会话里选引擎行 → 自动新建会话并带过输入」的宿主侧**：宿主不自己建会话，而是在提交时以 `SESSION_ENGINE_NEEDS_NEW_SESSION` 拒收（不问拥有者、不写归属、不调主模型），由界面新建会话后用同一份正文与选择重发。已归别的插件的会话选另一家引擎同样回这个码（归属不转让，R1）                                                        | 宿主擅自建会话会让 `session.submit` 的返回值暗中换成另一条会话，界面无从感知要跳转；拒收码是中性、显式、零副作用的      |
| T2  | **空会话判据只有一份**：直接复用宿主 `session-empty.ts` 的 `sessionIsEmpty`（与 `session.is-empty` 同源：无 `user.message`、空闲、`lastSeq = 0`、平台队列空、无挂起请求、未归档）。只对「带引擎选择、且会话无归属、且是直接提交」判；已归拥有者的会话不再判（p1-0 E8）；队列放行的那一句在提交时已判过，放行时不再判（它自己可能正排在队里） | p1-0 §3 指出插件「记录数为 0」与宿主「无 `user.message`」两个判据不一致；判据由宿主在问认领之前统一给出，插件不必再自判 |
| T3  | **点了引擎的一句即整会话持有**：拥有者认领（`claimed`）后，宿主写归属事实，不论插件是否回 `holdSession: true`                                                                                                                                                                                                                                | 「整会话持有」是 P1 的不变量；若插件漏回 `holdSession`，下一句无选择时会落到主模型，违反「不静默互换」                  |
| T4  | **单一归属事实**：宿主写归属前重读日志，已有就不再写（p1-0 E6：插件绑定与宿主 `holdSession` 各写一条的疑似红）                                                                                                                                                                                                                               | 归属「一经写定不转让、后写的不算」，重复写语义上无害但违反「恰好一条」                                                  |
| T5  | **档位校验对声明的静态上限**（`declares.sessionEngines[].permissionLevels`），不在提交时重新调列表 control 取行级档位                                                                                                                                                                                                                        | 每句提交都启动一次插件列表（可能起本机进程）代价过高；行级收窄由列表给界面禁用，插件认领时仍可按行拒收                  |
| T6  | **档位必填**：引擎选择缺 `permission` 即拒（`INVALID_PARAMS`，沿用既有文字），宿主 `sandboxMode` 的缺省最宽档不参与引擎路径；内部传给 `host.submit` 的沙箱档位固定为最窄的 `read-only` 占位（这一句不会落到主模型）                                                                                                                          | p1-plan R11                                                                                                             |
| T7  | **认领抛错原样抛出，不改写成 `SESSION_ENGINE_UNCLAIMED`**；只有「拥有者不在场 / 未声明该引擎 / 认领回 `unclaimed`」用新码                                                                                                                                                                                                                    | 与既有「认领失败原样抛给提交方」一致，也都 fail-closed；插件（P1-e）抛的恢复态错误码不会被宿主抹平                      |
| T8  | **列表 control 回值两种形状都收**：数组，或 `{ models: 数组 }`                                                                                                                                                                                                                                                                               | P1-e 并行实现，方案未定形状；两种都收免得联调卡住，宿主只校验行结构                                                     |
| T9  | 列表失败按引擎粒度：一家（一个引擎）列表抛错或回不合规的行，只缺它的行，`failures` 里带 `{ owner, engineId, code }`；code 取宿主错误码，否则 `SESSION_ENGINE_LIST_FAILED`，行不合规为 `SESSION_ENGINE_LIST_INVALID`                                                                                                                          | p1-plan §2.1（2）「单个插件列表失败只让该插件的行缺席并带回稳定错误码」                                                 |

## 3. 接口（给 P1-c / P1-e）

### 3.1 `session.engines.list`

- 入参：`{ workspaceId? }`，缺省取宿主当前选中的工作区。
- 宿主调每个已启用插件声明的 `sessionEngines[].models` control，入参 `{ workspaceId?, engineId }`。
- 回参：`{ models: Row[], failures: { owner, engineId, code }[] }`，没有任何声明时两格都为空。
- `Row`（宿主补的格在前）：`owner`（插件 id，宿主补，插件自报的丢弃）、`engineId`（宿主补）、`engineTitle`、`brandIcon`（声明里的种子，界面按 `owner` 的 `brandIcons` 解析）、`ref`（≤1024，插件私有不透明串，引擎内不重复）、`displayName`、`sourceId`、`sourceTitle`（来源分组）、`sourceKind?`（供应商标种子）、`capabilities?: { inputModalities?: ('text'|'image'|'audio'|'video')[]; thinking?: boolean }`、`ready: boolean`、`permissionLevels`（行上报值与声明上限的交集，按四档升序；行没报即取上限）。

### 3.2 `session.submit` 带引擎选择

```
{ sessionId, text, inputId?, annotations?,
  modelSelection: { kind: 'engine', owner, engineId, ref },
  permission: 'read-only' | 'ask-outside' | 'native-auto' | 'full' }
```

- 不要同时带 `modelProfileId` / `thinkingValue`（`INVALID_PARAMS`）。`sandboxMode` 带了也不用。
- 失败码（`error.data.code`，`error.data.pluginId` = owner，均无副作用）：
  - `SESSION_ENGINE_UNCLAIMED`：owner 已停用 / 不在场 / 没声明该 `engineId` / 认领回 `unclaimed`（含队列放行时）。
  - `SESSION_ENGINE_NEEDS_NEW_SESSION`：这条会话不空（已有主模型对话、队列里压着一句、有挂起请求等），或已归别的插件。
  - `SESSION_ENGINE_PERMISSION_UNAVAILABLE`：档位不在该引擎声明上限内。
  - 已归属且拥有者缺席时仍是既有 `SESSION_HOLDER_UNAVAILABLE`（判在前）。
- 常量从 `@topos/plugin-contract` 导入，不要手写字符串。

### 3.3 P1-c 实现「自动新建会话并带过输入」

两种入口都可以，推荐 A：

- A（事前）：用户在下拉里选中引擎行时，若当前会话已有归属插件且不是该行 owner，或 `session.is-empty` 返回 `{ empty: false }`，就按现有「新建会话」流程建一条新会话并切过去，草稿正文与附注随之带过去，然后在新会话里照常提交。
- B（兜底）：直接提交；收到 `SESSION_ENGINE_NEEDS_NEW_SESSION` 时同样新建会话，用**同一份正文、附注与引擎选择**重发（`inputId` 换新：旧的那条没有落任何记录）。宿主保证收到这个码时什么都没写，重发安全。

两条都不需要新文字：这是自动行为，不出提示。

### 3.4 P1-e 插件侧

- `claim` 里读 `input.engine`（只有声明了该引擎的插件自己会收到；别的插件不会被问到）。
- 宿主在问你之前已经保证：会话无归属时它是空会话（判据同 `session.is-empty`）；有归属时归属就是你。**插件不必、也不应再用「日志记录数为 0」判空**（p1-0 E1/E5 的误拒就出在这里）；若要留一道自检，请判「无 `user.message`」，与宿主同源。
- 认领成功后宿主会写归属事实（即使你没回 `holdSession: true`）；你若在认领里自己写了，宿主不会再写第二条。建议插件不再自己写，归属事实交给宿主。
- 列表 control 回数组（或 `{ models }`），行格式见 §3.1；不必回 `owner` / `engineId`，回了也会被丢弃。

## 4. 测试

新增 `packages/topos-host/test/p1b-session-engines.test.ts`（14 条），全部经真实 `ToposHost` 与控制面入口 `dispatchControl`；主模型用记录型 driver，断言调用次数；归属事实从会话日志读。不断言文案，不用固定 sleep，import 用 `@/`。

先红：实现前先写的 13 条里 12 条红（「不带引擎选择仍交主模型」是防回归守卫，实现前即绿）；E4（队列压着一句）那条是实现后补的，它的区分力由变异 M4 证明。实现后 14 条全绿。

| 场景                                                                                  | 对应 p1-0 / p1-plan |
| ------------------------------------------------------------------------------------- | ------------------- |
| 列表：甲乙各一行，owner / engineId 宿主补，自报值丢弃；档位收窄到声明上限；没报取上限 | P1-b 列表           |
| 列表：一家抛错 / 回不合规行，只缺它并带码，另一家照常                                 | P1-b 列表           |
| 列表：没有声明时为空，不调任何 control                                                | 无声明行为不变      |
| 提交：只问拥有者（乙谁都认领也不被问）；选择原样交给拥有者；主模型 0 次；归属恰好一条 | P1-b 提交、E6       |
| 拥有者在认领里自己写了归属：宿主不再写，仍恰好一条                                    | E6                  |
| 拥有者不认领：`SESSION_ENGINE_UNCLAIMED`，主模型 0 次、无归属、相位回 idle            | 静默回落修复        |
| 拥有者不在场 / 没声明该引擎：`SESSION_ENGINE_UNCLAIMED`，主模型 0 次                  | P1-b 提交           |
| 档位越上限、缺档位、与主模型参数并用：全拒，拥有者不被问                              | R11                 |
| 已有主模型对话：`SESSION_ENGINE_NEEDS_NEW_SESSION`，无副作用；新会话里同一句成功      | D2 推荐、E3         |
| 无用户消息但平台队列压着一句：同样要求新会话                                          | E4                  |
| 已归甲的会话选乙：要求新会话，归属不变                                                | R1                  |
| 已归拥有者的会话再发一句：不再判空，档位每句可变                                      | E8                  |
| 交平台排队的一句：放行时只问拥有者并带选择；放行时不认领同样拒收，主模型 0 次         | 队列放行            |
| 不带引擎选择：没人认领仍交主模型                                                      | 既有行为不变        |

未覆盖：E2（日志未落盘）由 `sessionIsEmpty` 既有逻辑覆盖，本切片没另写；E5（宿主重启后）的判据从日志读、与 E1 同一路径，没另写重启用例；E7（并发两次首句）靠既有 `serializeSessionPreparation` 按会话串行 + 第二句读到归属事实，没写并发用例；E9 属插件绑定写入，归 P1-e。

### 受影响范围回归

| 范围                                                                                                                          | 结果                     |
| ----------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| topos-host 中凡引用 `session.submit` / `host.submit` / `claimSessionInput` / 归属事实的用例（含新文件）                       | 55 个文件 / 322 条，全绿 |
| topos-plugin-runtime 全量                                                                                                     | 61 个文件 / 469 条，全绿 |
| topos-plugin-contract 全量                                                                                                    | 335 条，全绿             |
| topos-plugin-acceptance `test/host` 下 session-holder-gate / session-input / session-present / external-plugin-lifecycle 相关 | 14 个文件 / 32 条，全绿  |

### 静态检查与门禁

- typecheck（`tsc --noEmit`）：topos-host、topos-plugin-runtime、topos-plugin-contract 通过（先重建了上游 dist）。
- ESLint（`--max-warnings=0`）与 Prettier：全部改动文件通过。
- 插件边界门禁：`platform-neutral-vocabulary` 只剩基线 1 条（`online-update.rs -> work`）；`platform-plugin-ownership` 只剩基线两项（`r35-attach-readiness.test.ts` 的 `memory`、`online-update.rs` 的 `work`）。**本切片没有新增命中。**
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：PASS（tier=delta）；5 条 info 都是分支上已有的 control 变更。

## 5. 变异检验

每处：改坏一处 → 跑 `p1b-session-engines.test.ts` → 记录变红 → 用 Edit 逐字节还原；改动前后两个实现文件的 shasum 一致。

| #   | 改坏哪里                                                          | 变红 |
| --- | ----------------------------------------------------------------- | ---- |
| M1  | `assertUnheld` 去掉引擎分支（未认领回落 `return false` 交主模型） | 2    |
| M2  | 只问者退回只看归属（`only = holder`，放开 `heldBy` 式过滤）       | 4    |
| M3  | 写归属前不再重读（总是追加）                                      | 1    |
| M4  | 去掉空会话判据                                                    | 2    |
| M5  | 列表行的 owner 改为信任插件自报                                   | 1    |
| M6  | 去掉档位上限校验                                                  | 1    |

6 处全部被杀死。

## 6. 已知口子

- 行级 `permissionLevels`（比声明上限更窄的那部分）宿主提交时不校验（T5），靠界面禁用与插件认领时拒收。
- 端到端 BDD（`e2e/features/`）归 P1-h；本切片的端到端证据是真实宿主 + 控制面入口的用例。
- `SESSION_ENGINE_*` 三个码在界面上的解析与展示归 P1-c：按既有「归属插件缺席」的做法用插件目录解析显示名，**不得新增未获批文字**；`SESSION_ENGINE_NEEDS_NEW_SESSION` 按 §3.3 自动处理，不出提示。
- 命令行组合根没有模型菜单，未接 `session.engines.list`（p1-plan §2.1（2））；命令行在已归属会话里继续提问走既有归属路径，不受影响。
