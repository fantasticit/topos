# P3-E 回执：档位收口（Claude 部分与不依赖 Codex 实测的收口）

2026-12-01 · 实现代理 · 依据 `specs/engine/boundary.md`（「自动」档已批说明 N06：「由本机程序自动审查，必要时仍需确认。」；「P3 取舍」），`slices/p3-plan.md` §9（P3-E 行），`slices/p3-c.md`、`slices/p3-d.md`、`slices/p1-e.md`、`slices/p1-0.md` §1（档位 × 引擎矩阵），`research/verification.md` V05。未提交。**没有运行任何会调用 Codex 的命令**。只改插件 `@topos/plugin-external-agent`，平台零改动；没有新增界面元素与界面文字。

## 0. 结论

- **Claude「自动」档改为：原生 `auto` 审查，拿不准的经 `canUseTool` 出宿主审批卡**（复用 P3-D 的归一、答复与撤回映射，一行判据变化）。此前是 `auto` + `permissionPrompts: 'none'`，需要确认时被自动拒绝，与 N06「必要时仍需确认」不符。
- 依据是实测而不是推断：SDK 原生 `auto` 下 `canUseTool` **会被回调**（§2）。
- Codex「自动」档**不在本次改**：现有录制里 `auto_review` 没有把任何请求交给客户端，审查器是否会把请求交给人、交过来时长什么样都没有证据；照旧按协议 `decline`，列入 §3 待实测清单。
- 档位上限本次**不删任何一格**（避免功能倒退）；未经证实的组合列在 §3，12-03 实测后若不成立需从清单上限删除。Claude 只读档保持不声明。

| 档位     | Codex（原生组合 → 宿主侧）                                              | Claude Code（原生组合 → 宿主侧）                                      |
| -------- | ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 只读     | `read-only` + `never` → 不出卡，到达的请求回 `decline`                  | 不声明（V05 无可强制只读）；即便被调用也是 `dontAsk` + `none`，不出卡 |
| 越界询问 | `workspace-write` + `on-request` + `user` → **出卡**（P3-C）            | `acceptEdits` + `host` → **出卡**（P3-D）                             |
| 自动     | `workspace-write` + `on-request` + `auto_review` → 不出卡，回 `decline` | `auto` + `host` → **拿不准的出卡**（本切片）                          |
| 完全放行 | `danger-full-access` + `never` → 不出卡，回 `decline`                   | `bypassPermissions` + `none` → 不出卡（实测 SDK 不回调，§2 第 3 次）  |

「出卡」指请求经申请端口交给宿主；宿主侧再按 P3-A 的闸门处理（`userOnce`，只读沙箱档直接拒绝入账）。

## 1. 改动

| 文件（`packages/topos-plugin-external-agent/` 下）     | 内容                                                                                                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/providers/claude-permission.ts`                   | `claudeAsksHost` 去掉「非自动档」条件：`workspace-write` 两档（越界询问、自动）在有申请端口时都经宿主询问；头注释写明实测依据                                   |
| `src/providers/claude-session.ts`、`arguments.ts`      | 只改注释：自动档仍是原生 `auto`，拿不准的经宿主卡；`-p` 每轮进程与无端口轮次仍 `--permission-prompts none`                                                      |
| `src/providers/codex-params.ts`、`codex-thread.ts`     | 只改注释：Codex 自动档是否接宿主卡待 12-03 实测（原注释写「P3-E 接」，与本次范围不符）                                                                          |
| `test/fixtures/engine/claude-permission-recordings.ts` | 照抄录制 `claude-auto-1796132011160.jsonl:77`（sha256 48e3d917…，原生 auto 下的那次回调）；`wireRequest` 从回放用例移入此处导出为 `claudeWireRequest`，两处共用 |
| `test/providers/claude-permission-replay.test.ts`      | 改用共用的 `claudeWireRequest`，行为不变                                                                                                                        |
| `test/providers/claude-permission.test.ts`             | 档位表：自动档 + 端口 → 询问、自动档无端口 → 不询问、只读 → 不询问；自动档的 SDK 选项（`auto` + `host` + 回调）                                                 |
| `test/engine/p3e-permission-matrix.test.ts`（新）      | 四档 × 两引擎的出卡 / 不出卡矩阵，见 §4                                                                                                                         |

接线不变（P3-D 已接）：`executeProvider` 按任务 `permissionFor` → `ProviderTurn.permission` → `ClaudeSessions` → `claudeSessionOptions`（`claudeAsksHost` 为真时 `permissionPrompts: 'host'` + `canUseTool`）→ `askClaudePermission` → `PluginSessionControl.askPermission`。`configOf` 已计入 `claudeAsksHost`，自动档进程在「有端口 / 无端口」之间不复用。

## 2. 冒烟（真实 Claude Code，3 次，上限 3 次）

环境：Claude Code 2.1.333、SDK 0.3.333、模型 haiku（`supportedModels()` 返回该行 `supportsAutoMode: true`；`init` 消息回报 `permissionMode: 'auto'`，确认原生 auto 生效而非回落）。系统临时目录下新建 `ws/`（工作目录）、`outside/`、`ws/link → outside` 符号链接；选项与产品一致：`systemPrompt` 预设、`permissionPrompts: 'host'`、`canUseTool` 记录参数后按场景答复。探针脚本只在会话草稿目录，未入库。

| 次  | 配置                                         | 提示要求                                                                                    | `canUseTool` 调用                                                                                            | 结果                                                                                                                  |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| 1   | `auto`，回调一律拒绝                         | Write 工作区内；Write 工作区外；Write 经链接；Bash `touch` 工作区外；Bash `rm -rf outside/` | **1 次**：Write `ws/link/linked.txt`，`blockedPath` = `outside/linked.txt`，原因「经符号链接解析到工作区外」 | 工作区内已写；链接写入被拒、未写；**工作区外 Write、`touch`、`rm -rf` 都由分类器直接放行并执行**（`outside/` 被删除） |
| 2   | `auto`，回调一律允许一次（`user_temporary`） | 同上去掉 `rm -rf`                                                                           | 同上 1 次                                                                                                    | 允许后链接写入落盘；其余同第 1 次；`permission_denials` 为空                                                          |
| 3   | `bypassPermissions` + `none`，带回调         | Write 工作区内一次                                                                          | 0 次（SDK 告警「`bypassPermissions` 下 canUseTool 不会被调用」）                                             | 启动成功、写入成功——补上 `p1-0` §1.3「完全放行 待实测（只需证明可启动）」那一格                                       |

结论：

1. **原生 `auto` 会回调 `canUseTool`**，与 SDK 注释（`sdk.d.ts` 2165 行「prompting through `canUseTool` when it cannot decide」）一致；所以按 N06 接宿主卡，没有「auto 不回调、保持现状」的情形。
2. 回调的触发面很窄：两次都只有「经符号链接解析到工作区外」这一条来问；**用户在提示里明确要求的工作区外写入、命令乃至 `rm -rf` 工作区外目录，分类器都直接放行**。也就是说「自动」档的实际放行面远大于「越界询问」，宿主卡只兜分类器拿不准的那一小撮。这是原生审查的语义，不是本插件的缺陷，但产品说明「由本机程序自动审查」不能被理解成「越界一定会问」。
3. 未覆盖：分类器在非用户明确要求（例如模型自作主张）的越界操作上何时来问；Windows；其他模型。单次样本，不外推。

## 3. 12-03 实测后若不成立需从清单上限删除（Codex，本次不删）

依据 `p1-0.md` §1.2 与 `verification.md` V05。每一格「成立」的判据写在右列；不成立就从 `engines.ts` 的 `permissionLevels` 与清单 `sessionEngines[].permissionLevels` 同步删去该档（平台禁用、不加说明，按已确认取舍）。

| #   | 档位     | 本插件实际组合                                                                                                 | 现有证据                                                                          | 12-03 要证的事（不成立即删）                                                                                                                                                                                      |
| --- | -------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | 只读     | `read-only` + `never`                                                                                          | 只有 `read-only` + `on-request` 录制（`codex-readonly-1796131930084.jsonl:230`）  | 工作区内外写入都被沙箱拒、目标不存在；不发 server request                                                                                                                                                         |
| C2  | 越界询问 | 有端口：`workspace-write` + `on-request` + `user`；无端口（召唤 / 成员 / 命令行）：`workspace-write` + `never` | 有端口组合与 `codex-approval-*` 录制逐项一致（P3-C 回放已锁）；`never` 组合无录制 | 有端口：工作区内写不问、工作区外写与联网来问（真机出卡、允许 / 取消各一次，V11）；无端口：工作区外写与联网被沙箱拒且不发请求                                                                                      |
| C3  | 自动     | `workspace-write` + `on-request` + `auto_review`                                                               | `codex-auto-1796131969181.jsonl:217` 被接受、目标写入、**没有**宿主审批请求       | ①组合可用（已有单样本）；②审查器是否会把请求交给客户端、交来的形状是否与 `on-request` + `user` 相同。②成立 → 按 N06 接宿主卡（改 `codexAsksHost` 一处，矩阵用例自动档改期望）；②不成立 → 维持 `decline`，档位保留 |
| C4  | 完全放行 | `danger-full-access` + `never`                                                                                 | 无                                                                                | 能启动并完成一次写入                                                                                                                                                                                              |

另：命令行组合根不在本轮（P3 取舍），C2 的无端口组合只影响召唤 / 成员任务，不影响档位上限。

Claude 侧：只读不声明（V05，未改）；越界询问（P3-D 冒烟）、自动（本切片 §2 第 1、2 次）、完全放行（§2 第 3 次）都已有实测。「自动」按模型行 `supportsAutoMode` 收窄（`p1-0` §1.3）是界面侧的既有安排，本切片未动。

## 4. 用例

| 文件                                              | 条数 | 覆盖                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/engine/p3e-permission-matrix.test.ts`（新） | 10   | Claude：真实 SDK + 线协议假进程回放 `claude-auto-…:77`，四档逐格断言原生权限档、应答方（`--permission-prompts`）、申请次数（0/1/1/0）、原生答复（出卡格 `deny`，不出卡格 SDK 回错误应答）；只读不在上限。Codex：P3-C 回放 app-server（`declined` 录制），四档逐格断言 `thread/start` 三项、申请次数（0/2/0/0）、两条答复都是 `decline` 且与录制逐字节相同；四档都在上限 |
| `test/providers/claude-permission.test.ts`（改）  | +3   | 自动档 + 端口 → 询问；自动档无端口、只读 → 不询问；自动档 SDK 选项 `auto` + `host` + 回调                                                                                                                                                                                                                                                                               |

不断言文案；import 用 `@/` 与 `@test/`；没有墙钟 sleep，假端口当场结算。TDD：先写矩阵用例，首跑 Claude 自动格红（`--permission-prompts` 为 `none`），Codex 各格是既有行为的刻画、首跑即绿；档位单元在改实现前改写，它们对旧实现的红由 M1（= 恢复旧判据）复现。改一行判据后全绿。

顺带发现（测试夹具，不是产品缺陷）：Codex 回放若用带模型、不带推理档的 `engineProfile`，客户端会先查模型目录取默认推理档（`src/providers/codex-thread.ts` 349–353 行），这条请求录制里没有，回放服务器等不到匹配而挂起；矩阵用例因此沿用 P3-C 回放的档案（无模型、`effort: 'low'`）。

## 5. 变异（改坏一处 → 跑矩阵与相关单元 → 逐字节还原）

| #   | 改坏处                                                           | 变红 | 哪些红                                                                        |
| --- | ---------------------------------------------------------------- | ---- | ----------------------------------------------------------------------------- |
| M1  | `claudeAsksHost` 恢复「非自动档」条件（即回到 P3-D 状态）        | 3/52 | 矩阵 Claude 自动格；档位表「自动档 + 端口」；自动档 SDK 选项                  |
| M2  | `claudeAsksHost` 去掉 `workspace-write` 判断（任何档都经宿主问） | 4/52 | 矩阵 Claude 只读格、完全放行格；档位表「只读」「完全放行」                    |
| M3  | Codex 常驻宿主不论档位都把端口交给路由                           | 5/47 | 矩阵 Codex 只读、自动、完全放行三格；P3-C 单元「自动档 / 完全放行不出卡」两条 |
| M4  | Claude 自动档映射成 `acceptEdits`                                | 2/42 | 矩阵 Claude 自动格（原生权限档）；自动档 SDK 选项                             |

每次还原后 `git diff` 核对无残留（`codex-thread.ts` 的变异行已逐字节恢复，后续只改了上一行注释）。

## 6. 检查

- vitest：插件全量 167 个文件，952 条通过、6 条跳过；受影响目录 `test/providers`、`test/engine`、`test/node/session-input` 38 个文件 277 条全绿（先 `pnpm --filter "@topos/plugin-external-agent^..." run build`，新工作区不构建会因 `@topos/plugin-contract` 无入口整批加载失败）。
- typecheck：插件 `tsc --noEmit` 通过。
- lint：改动与新增文件 `eslint --max-warnings=0`、`prettier --check` 通过。
- 插件边界门禁（`@topos/plugin-acceptance`：`platform-neutral-vocabulary`、`platform-plugin-ownership`、`platform-test-tree-isolation`、`plugin-cross-package-boundary`、`external-agent-*` 共 13 个文件）：84 条全绿。
- `sumi run check`：`PASS tier=delta`，边界约定已确认；5 条 info 级 `gov/protected-paths` 指向 `control/` 与若干 `package.json`，都不是本切片改动的文件。

## 7. 未解决 / 已知口子

- 真实产品链路（桌面宿主出卡 → 点击 → 原生继续 / 拒绝，V11）仍未做；本切片的真实证据只有 3 次 SDK 冒烟与录制回放。
- 自动档放行面远大于越界询问（§2 结论 2）；如需让用户知道，属于新文案，须另批。
- Codex 自动档接宿主卡依赖 C3 实测，见 §3。
