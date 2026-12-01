# P1-e 回执：插件侧整会话执行引擎（Codex / Claude Code）

2026-12-01 · 实现代理 · 工作区 `codex-ux6-engine-p1e`（基于 P1-a）。依据 `slices/p1-plan.md` §2.2 / §4 P1-e 行、`slices/p1-a.md`、`slices/p1-0.md`、`specs/engine/boundary.md`（含「P1/P2 取舍」「文案批准」「自主推进授权」）、`slices/copy-drafts-p1-p3.md` A.3、指挥转来的 P1-b 宿主接口说明。未提交。路径相对仓库根。

只改 `packages/topos-plugin-external-agent`。不含 P1-f（恢复行改跟引擎选择）与 P1-g（删除 @ 派发），平台包一字未动。没有运行任何 Codex 命令。

## 0. 结论

- 清单协议 1.10 → **1.13**，声明 `sessionEngines` 两项；两款引擎各有一个列模型 control（检查请求进程、主目录、不联网）。
- 选了引擎行的首句由本插件认领即绑定、整会话持有；执行目录 = 工作区根，不建隔离目录，续作也不迁。
- 四档映射到两款 CLI 原生配置，每一档都显式给出，不再落到「不给即最宽」。
- 授权按「引擎 × 工作区 × 档位」一次，降档不问，「完全放行」不弹卡（菜单二次确认即授权）；授权卡逐字用获批推荐稿。
- 会话展示投 `engineBinding`；执行者在没有执行事实时也显示引擎身份。

## 1. 与 P1-b 宿主接口的对齐（指挥转达）

| 宿主约定                                                                                                   | 本切片做法                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| claim 里读 `input.engine`，只有声明该引擎的插件收到                                                        | `session-input/index.ts` 把 `context.input.engine` 交给 `bindingForRoutedInput`；没有选择也没有绑定时照旧 `unclaimed`                                                                                                               |
| 宿主问前已保证：无归属即空会话；去掉 `session-bind.ts` 的「记录数为 0」判空，若保留改判「无 user.message」 | 两处都改为「日志里没有 `user.message`」：新路径 `session-input/engine-bind.ts`，旧召唤 / 同伴路径 `node/session-bind.ts`（保留自检，与宿主 `session-empty.ts` 同源）。补红用例：只有 `session.started` 的会话可以绑定（旧判据下红） |
| 归属事实由宿主写；插件自己写了宿主不写第二条                                                               | 模型优先绑定**不自写**归属，只回 `holdSession: true`。召唤 / 同伴路径（`session-bind.ts`）仍按原设计自写归属，未动                                                                                                                  |
| 列表 control 入参 `{ workspaceId?, engineId }`，返回数组或 `{ models }`，owner / engineId 不用回           | 返回 `{ models: EngineModelRow[] }`，行内不带 owner / engineId。每款引擎一个方法名（清单 `sessionEngines[].models`）；入参给了 `engineId` 且与方法所属引擎不一致时拒绝                                                              |

行形状（宿主据此校验，假设与 P1-b 一致，联调时核对）：`{ ref, displayName, sourceId, sourceTitle, sourceKind, ready, permissionLevels, capabilities? }`。其中 `capabilities = { inputModalities?, thinking? }`，缺省即未知。

## 2. 改动

| 文件                                                                                                             | 改动                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`                                                                                                   | 协议 1.13；`declares.sessionEngines`：`codex`（Codex，品牌图标 `codex`，四档）、`claude-cli`（Claude Code，品牌图标 `claude`，越界询问 / 自动 / 完全放行）；`controls` 加 `external-agent.engines.codex.models`、`external-agent.engines.claude.models`；**检查请求**里 `claude` 加前缀 `--output-format stream-json --verbose --input-format stream-json`，`maxCount` 3 → 5（不尾随，60 字节 ≤ 64）。这是清单权限变化，插件升级后需重新授权 |
| `src/engine/engines.ts`（新）                                                                                    | 引擎表（显示名、品牌种子、命令、列模型方法、来源 OpenAI / Anthropic、静态档位）；行引用 `<引擎>:<模型>`；四档 ↔ `ExternalAccess`；合成档案（名字即引擎显示名，标识 `engine:<引擎>`，只在插件内流转）                                                                                                                                                                                                                                         |
| `src/engine/engine-models.ts`（新）                                                                              | Codex `model/list` 翻页（`nextCursor` 为空或重复即停，上限 20 页，隐藏行不列）；Claude Code 写 `control_request{subtype:'initialize'}`、读 `control_response.response.models`，按 `supportsAutoMode` 收窄「自动」；缓存（见 §6 第 5 条）                                                                                                                                                                                                     |
| `src/engine/engine-consent.ts`（新）                                                                             | 同意记录（工作区数据下 `engine-consents.json`，按引擎记最高档）；引擎授权卡（获批 A.3）；`engineTaskAuthorizer`                                                                                                                                                                                                                                                                                                                              |
| `src/engine/engine-task.ts`（新）                                                                                | 模型优先绑定 → 任务的执行者 / 档位 / `inPlace`；续作前把任务档位对齐到这一句                                                                                                                                                                                                                                                                                                                                                                 |
| `src/node/session-input/engine-bind.ts`（新）                                                                    | 首句即绑定、已绑定时的引擎一致性校验、确认送出后写回档位                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/node/session-input/bound-session.ts`                                                                        | 路由在提交锁内完成首句绑定；`start` 确认后才写回档位（被 `abandon` 的一句不改）；模型优先绑定用引擎授权器，其余绑定沿用逐任务授权卡                                                                                                                                                                                                                                                                                                          |
| `src/node/session-input/index.ts`                                                                                | claim 传 `input.engine`；会话展示投 `engineBinding { owner, engineId, ref, permission, label }`（召唤 / 同伴绑定不投）                                                                                                                                                                                                                                                                                                                       |
| `src/node/session-input/session-source.ts`                                                                       | 没有执行事实时，模型优先绑定的执行者取引擎身份                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/node/profile-check-control.ts`、`src/plugin.ts`                                                             | 检查 control 同时持有两个列模型方法并在入口注册                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/session-binding.ts`                                                                                         | 绑定新增 `engineModel { engineId, ref, model, permission }`；引擎 / 模型不可替换、档位可变；从零拼绑定的写入方不会冲掉这一格                                                                                                                                                                                                                                                                                                                 |
| `src/direct.ts`                                                                                                  | 模型优先绑定开任务不查档案，带显式档位与 `inPlace`；续作前对齐档位                                                                                                                                                                                                                                                                                                                                                                           |
| `src/workspace.ts`、`src/task-types.ts`、`src/task-directory.ts`、`src/task-manager.ts`、`src/node/workspace.ts` | `ExecutionDirectory.inPlace`：`cwd` = 工作区根，不建工作树 / 独立目录，`isolateLegacyTask` 跳过；执行互斥按工作区根串行                                                                                                                                                                                                                                                                                                                      |
| `src/ports.ts`、`src/providers/arguments.ts`、`src/providers/codex.ts`                                           | `ExternalAccess.nativeReview`（「自动」档）；两家档位映射见 §3                                                                                                                                                                                                                                                                                                                                                                               |
| `src/providers/json-rpc.ts`                                                                                      | Codex 三类原生审批请求回协议里的拒绝，不再回「不支持的方法」                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/node/session-bind.ts`                                                                                       | 空会话判据改为「无 `user.message`」（§1）                                                                                                                                                                                                                                                                                                                                                                                                    |

## 3. 档位映射表与出处

| 档位                   | Codex（app-server `thread/start`）                                                         | Claude Code（`claude -p` 参数）                               | P1 越界行为                        |
| ---------------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ---------------------------------- |
| 只读 `read-only`       | `sandbox: read-only`、`approvalPolicy: never`                                              | **不声明**（无可强制的只读，V05）                             | 沙箱拒                             |
| 越界询问 `ask-outside` | `sandbox: workspace-write`、`approvalPolicy: never`                                        | `--permission-mode acceptEdits` + `--permission-prompts none` | 沙箱 / 权限拒，不出卡              |
| 自动 `native-auto`     | `sandbox: workspace-write`、`approvalPolicy: on-request`、`approvalsReviewer: auto_review` | `--permission-mode auto` + `--permission-prompts none`        | 本机程序自审；仍要人确认的请求被拒 |
| 完全放行 `full`        | `sandbox: danger-full-access`、`approvalPolicy: never`                                     | `--permission-mode bypassPermissions`                         | 不越界（菜单二次确认）             |

出处：

- Codex 取值：`research/codex-schema/codex_app_server_protocol.v2.schemas.json` 的 `SandboxMode`、`AskForApproval`、`ApprovalsReviewer`、`ThreadStartParams`（`p1-0.md` §1.2 行号）。
- 「自动」配 `on-request`：schema 说 `auto_review` 只审审批请求，`never` 下不产生请求；而且录制 `codex-auto-1796131969181.jsonl:7` 实测接受的正是 `workspace-write + on-request(长度 10) + auto_review`。
- 拒绝答复的形状：`probes/codex.mjs` 与 `codex-permissions-1796131783413.jsonl` 的 `{decision:'decline'}`、`{permissions:{}, scope:'turn'}`。
- Claude 取值：SDK 0.3.333 `sdk.d.ts` 的 `PermissionMode`、`ModelInfo.supportsAutoMode`；`--permission-prompts none` 是既有实现（`arguments.ts` 注释引 `claude --help`）；`auto` 被接受见 `claude-auto-1796132011160.jsonl`。
- Claude 列模型：SDK 启动参数前五个（`sdk.mjs`，与录制 `claude-catalog-*.jsonl:3` 的参数长度 15/11/9/14/11 一致）；应答形状见 `sdk.d.ts` 的 `SDKControlInitializeResponse.models` 与 `ControlResponse`。

## 4. 测试（先红后绿）

| 文件                                            | 条数 | 先红                 | 覆盖                                                                                                                                                                                                                    |
| ----------------------------------------------- | ---- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/engine/p1e-permission-mapping.test.ts`    | 14   | 6                    | 四档都显式给出；Codex 每档 `thread/start`；Claude 每档 argv；三类审批请求回拒绝；**回放层**：本插件发出的参数与录制同组合时逐项一致，且录制里工作区外文件不存在（只读、越界询问），「自动」与录制的审查器、策略长度一致 |
| `test/engine/p1e-engine-models.test.ts`         | 7    | 整文件（模块不存在） | 翻页与重复游标停止、隐藏行、来源、检查请求参数与主目录；按 `supportsAutoMode` 收窄；**回放**录制的 `model/list` 与初始化模型目录；未授权不出行；暂不可用时给上次的行并标 `ready:false`                                  |
| `test/engine/p1e-engine-models-control.test.ts` | 3    | 1                    | control 从检查服务接通；启动参数落在清单检查前缀内（与平台 `argsAllowed` 同判据）；方法与 `engineId` 不符即拒                                                                                                           |
| `test/engine/p1e-engine-session.test.ts`        | 13   | 9                    | E1 / E2 / E3 / E6（插件一侧）/ E7 / E8；不认识的引擎、Claude 只读、引用与引擎不符一律拒；换模型 / 换引擎拒；召唤绑定不被改写；档位在确认送出后写回、被作废的一句不改；`engineBinding` 投影与执行者身份                  |
| `test/engine/p1e-engine-consent.test.ts`        | 5    | 整文件               | 首次问一次、同档与降档不问、升档再问；换工作区、换引擎各问；卡片只两个既有选项且带模型与工作区（断言数据，不断言文案）；完全放行不弹卡并记账；拒绝不记账                                                                |
| `test/engine/p1e-engine-dispatch.test.ts`       | 2    | 2                    | 合成执行者、显式档位、在工作区根执行、不调 `prepare`；换档后任务档位更新、续作不迁隔离目录                                                                                                                              |
| `test/engine/recorded-fixtures.ts`              | —    | —                    | 录制摘录（插件不得按路径读 `openspec/`，所以照抄进测试目录并注明原件行号）                                                                                                                                              |
| `test/node/session-bind.test.ts`（加 1 条）     | 1    | 1                    | 只有 `session.started` 的会话可以绑定                                                                                                                                                                                   |
| `test/package-manifest.test.ts`（改）           | 1 新 | 4                    | 协议 1.13；controls；`sessionEngines` 经平台清单解析后与插件引擎表一致                                                                                                                                                  |
| `test/plugin-entry.test.ts`（改）               | —    | —                    | 注册表多两个列模型方法                                                                                                                                                                                                  |

E6 插件一侧那条在实现前就是绿的（插件本来就不会给新路径写归属），作为防回归守卫保留。E4（有挂起请求 / 排队时）没有写：按 P1-b 的约定，宿主问之前已保证无归属即空会话，插件不重复判断宿主的队列状态。E5（重启后从磁盘读）与 E1 走同一判据；E9（追加日志失败）在新路径上不存在，因为模型优先绑定不写日志。

结果：

- 插件全量 vitest：136 个文件 / 733 条通过，3 条跳过（原有）。
- `tsc --noEmit`、`eslint src test --max-warnings=0`、`prettier --check` 全部通过。为了让测试解析到依赖，用 `pnpm --filter` 重建了 contract / core / node-api / runtime 的 dist（dist 是忽略文件）。
- 插件边界门禁（`topos-plugin-acceptance`：`platform-plugin-ownership`、`platform-neutral-vocabulary`、`plugin-cross-package-boundary`、`bundled-manifest-contract`）：只剩基线 3 处（`online-update.rs -> work` ×2、`r35-attach-readiness.test.ts -> memory`），与 P1-a 回执记的基线一致，**本切片没有新增命中**。中途发现过两处，已修：①引擎 id 起初用 `claude`，被 ownership 门禁在平台既有用例 `topos-host/test/local-model-provider.test.ts` 上命中，于是把 id 改为 `claude-cli`，守卫未动；②回放测试起初按路径读 `openspec/` 录制，被跨包门禁拦下，改为照抄摘录。
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：**PASS**（tier=delta）。5 条 info 都是本分支相对主干已有的 control 变更。

## 5. 变异检验（改坏 → 跑 `test/engine` → 记录 → 用 Edit 逐字节还原，shasum 校验 4 个文件 OK）

| #   | 改坏哪里                                              | 变红                                              |
| --- | ----------------------------------------------------- | ------------------------------------------------- |
| M1  | `engines.ts`：越界询问映射回 `{ level: 'full' }`      | 8 条（参数层 3、**回放层「越界询问」1**、授权 4） |
| M2  | `engine-bind.ts`：空会话判据退回 `records.length > 0` | 2 条（E1、E6）                                    |
| M3  | `engine-consent.ts`：同意记录键去掉工作区             | 1 条（换工作区各问一次）                          |
| M4  | `engine-models.ts`：去掉重复游标停止                  | 1 条（翻页）                                      |

4 处全部被杀死。M1 在回放层也变红：本插件发出的 sandbox 与「越界被拒」录制的 sandbox 不一致。

## 6. 按推荐做的取舍（用户授权「全部按推荐」）

1. **执行后端**：P1 用现有每轮进程（Codex 每轮 app-server、Claude `-p` + `--resume`），SDK 与常驻进程放 P2（裁决 D11）。
2. **「自动」档 Codex 配 `on-request`**，不用方案表里隐含的 `never`（理由见 §3）。代价：审查器批准的越界写会真的发生，录制 `codex-auto` 里工作区外的文件被写出（`after: true`）。这正是「自动」的语义，S02 的 N06 已写明。
3. **Claude 列模型用检查请求新增的一条精确前缀（不尾随）**，没有把整条检查请求放开成可尾随（`p1-0` 推荐「加检查前缀」）。
4. **未授权时列表一行都不给**（裁决 D5）：平台拒绝码（授权缺失、程序已变）→ 空数组；其余失败才回落到上次的行并标 `ready:false`。
5. **缓存只在本次激活内（内存）**，没有按 `(引擎, 可执行文件摘要)` 落到插件数据目录：插件拿不到可执行文件摘要，而重启后首次打开本来就要重新列一次。偏离方案 §2.2 第 2 条，在此记录。
6. **同意记录不含可执行文件摘要**：程序更新后，宿主程序授权会因摘要变化拒绝启动，走 P0-A 的 N18/N19。获批卡片里「本机程序更新后需重新授权」由这一层兑现。
7. **「完全放行」不弹卡，直接记作该档授权**（A.0：菜单二次确认即授权）；之后降档不问。
8. **空会话判据**取「无 `user.message`」；已有用户消息的会话拒收时沿用既有那句「已有原生会话不能切换执行引擎，请创建新会话。」，没有新增文字。按 D2 的裁决，界面（P1-c）会自动新建会话，这句只是兜底；它含内部用语这一点已在 D2 记过。
9. **选择本身不成立**（不认识的引擎、引用与引擎不符、档位不在引擎上限）以及**已绑定会话换引擎 / 换模型**：一律拒收，沿用既有「会话已经绑定执行引擎和目录，不能替换。」，不新增文字。
10. **档位校验只对引擎静态上限**；每行按模型收窄（Claude「自动」）由宿主按行上的 `permissionLevels` 校验。插件认领时不再重新列一次模型。
11. **引擎 id**：Codex 用 `codex`，Claude Code 用 `claude-cli`（方案建议 `claude`，见 §4 门禁一条）。品牌图标仍是 `claude`，`title` 是 N02「Claude Code」。
12. **同一工作区的引擎会话按工作区根串行执行**（与旧共享目录同一策略）。两条引擎会话同时在一个工作区里改文件，会排队而不是并行。

## 7. 需 12-03 实测（合并前）

- **Codex 四档里的 `never` 组合一次也没录过**（只读、越界询问、完全放行都是）：要证明越界写被拒、目标文件不存在、不发 server request。任一格没有证明，就按 `p1-0` §1.2 从清单 `permissionLevels` 删去该档。
- **Codex `model/list`**：在主目录下、只发 `initialize` + `model/list` 时是否出网（决定检查请求的 `network`）；分页游标的真实行为。代码已实现，结论待测。
- **Claude 初始化列模型**：不带 SDK 其余参数，只发 `{subtype:'initialize'}` 能否得到 `models`；是否出网；不带 `-p` 时进程能否在只写初始化请求时正常应答、被停止。
- **Claude 越界询问档**：`acceptEdits` 是否只放行工作区内编辑（P3-E 探针已排）。另记一条：P1 下除编辑外需询问的 Bash 一律被拒（R3），测试、构建在这一档跑不了。
- **Codex 自动档**：审查器判为需人确认的请求到达本插件时，回 `decline` 之后程序是否按拒绝继续本轮。
- Windows 上两款程序全部未验（V08）。

## 8. 已知口子

- 恢复行仍按收件人触发，在引擎会话里不出现：属于 P1-f。
- `@` 派发入口仍在：属于 P1-g。P1-e、P1-f、P1-g 必须同一次推送（p1-plan §6）。
- 平台侧 P1-b / P1-c / P1-d 在别的工作区，本切片只用夹具模拟宿主的认领与列表调用，没有做端到端联调。行形状与 `{ models }` 返回值以指挥转达的 P1-b 约定为准，联调时再核对。
- 宿主 `session.engines.list` 调列模型时如果不带 `engineId`，本插件按方法名判定引擎，同样可以工作。
