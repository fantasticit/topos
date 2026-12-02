# P0-B 诊断：脚注卡与处理记录分离

> 诊断代理产出，只定位、不改产品代码。基线：分支 `codex-ux6-engine`，HEAD `45eed9df2`。
> 结论先行：**四条路径在当前代码上都已正确，无需产品修改，只补回归证据。**
> 唯一能复现「脚注混进处理记录」的数据形态是 R29 修复（`6632b0811`，2026-11-30）之前落盘、且尚未被重启恢复纠正的旧脚注；重启恢复入口已接通并经实验证明能纠正，且幂等。

## 1. 证伪对象

研究稿（`research/plan.md`「现状根因」）记录的根因：`AppTranscript.tsx` 的 `isProcessRow` 把每轮「本轮执行信息」脚注卡（`conversation-message.ts` 的 `externalTurnFooterEvent`）当过程行，导致处理记录为空或计数错误。

当前代码对此已有三处处理（均来自 `6632b0811`）：

- 生产端：`packages/topos-plugin-external-agent/src/conversation-message.ts:19-41`，脚注帧带 `placement: 'footer'`、键 `turn:<instructionId>`。
- 展示端：`packages/topos-app/src/features/conversation/ui/transcript/AppTranscript.tsx:879-888` 的 `isProcessRow` 在 `:886` 排除 `placement === 'footer'`；`:699-704` 先算 `processRows`，再把 `footerRows` 与 `contentRows` 分开；`:746-751` 处理记录、正文、脚注三处各自渲染。
- 恢复端：`packages/topos-plugin-external-agent/src/turn-footer-recovery.ts:14-53`，扫描本任务的旧脚注帧，凡最新一帧不是 `placement: 'footer'` 或缺 `workspaceId` 的，追加一帧同键纠正帧（`:49-52`），不改旧日志。

需要证伪的是：这些处理是否在四条真实入口上都生效，而不是只在单测夹具上生效。

## 2. 实验方法（判别性探针，已删除）

两段式探针，均为临时测试文件，跑完已删除，工作区 `git status` 为空：

1. **插件侧**（`packages/topos-plugin-external-agent/test/` 下临时文件）：用真实组合函数 `createExternalSessionPresentation`（`node/session-presentation.ts:146`），平台呈现端口换成只收帧的替身；按真实顺序喂一轮 Codex 任务事件：`input` → `item/started`（commandExecution）→ commandExecution 完成 → fileChange 完成 → 文本 → `result(completed)` → `complete()`。收下每次 `present()` 的帧与 `runId`/`delivery`，按宿主 `plugin-session-presenter.ts:80-99` 的落盘形状拼成日志记录。再构造「R29 前旧数据」：删掉脚注的 `placement` 与 `workspaceId`，对它跑真实 `restoreExternalTurnFooters`，收下追加的纠正记录；对新数据也跑一次恢复，统计追加次数。
2. **应用侧**（`packages/topos-app/test/` 下临时文件）：读上一步的帧，
   - 实时：仿宿主 `live()`（`plugin-session-presenter.ts:101-115`）按 `(会话, runId)` 一份 `createServerJournal` 逐帧 `applyFrame`，在 输入后 / 工具开始后 / 工具结束后 / 结果前（会话相位 `running`）/ 完成后（`idle`）五个时点各渲染一次 `TranscriptPane`；
   - 历史回放：仿宿主 `history-replay.ts:113-116`，`replayEvents(records, { preserveRunScope: true })` 经 `replay-s1` 日志簿再 `applyFrame`；
   - 每次渲染后点开处理记录，统计 `[data-turn-process-summary]` 的 `data-process-count`、处理记录内的 `[data-row="view"]` 与 `[data-row="tool"]`、全页 `[data-row="view"]` 数量。不读任何文案或样式。

生产端实测帧序（同一 `runId = i1`，全部 `delivery: both`）：

| #    | 帧                                                                                   |
| ---- | ------------------------------------------------------------------------------------ |
| 0    | 发言状态占位（`__topos_state`，未完成）                                              |
| 1    | **脚注**（键 `turn:i1`，`placement: footer`）——在 `input` 时就发出，排在所有工具之前 |
| 2–4  | 工具 1：started / progress / finished                                                |
| 5–7  | 工具 2：started / progress / finished                                                |
| 8    | 告示（替身资料库无法发布 `x.ts` 产生的 warn 告示，属探针替身副作用，按设计计入过程） |
| 9–11 | 正文流、状态占位收尾、正文定稿                                                       |

整轮脚注帧只出现 1 次，`complete()` 不重发。

## 3. 四条路径结论

| 路径               | 结论       | 实验证据                                                                                                                                                                                                                                                                               |
| ------------------ | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 实时运行中         | **已正确** | 输入后、工具开始后、工具结束后、结果前四个时点：处理记录不出现（`summary = null`，运行中不汇总），脚注行 1 个且不在处理记录内，工具行数 = 0/1/2/2 与已到达工具数一致。                                                                                                                 |
| 完成               | **已正确** | 完成后同一轮 1 个助手段，处理记录计数 3 = 2 个工具 + 1 条 warn 告示；处理记录内工具 2、脚注 0；全页脚注 1。                                                                                                                                                                            |
| 历史回放（新数据） | **已正确** | 计数 3、处理记录内工具 2、脚注 0、全页脚注 1，与实时完成态逐项一致。                                                                                                                                                                                                                   |
| 重启恢复           | **已正确** | 旧数据未纠正时回放：计数 **4**、处理记录内脚注 **1**（即研究稿描述的缺陷形态，证明探针有区分力）；跑真实 `restoreExternalTurnFooters` 后追加 1 条纠正帧，再回放：计数 3、处理记录内脚注 0、全页脚注 1，模型里同键只剩 1 行且 `placement = footer`。对新数据再跑恢复追加 0 次（幂等）。 |

补充核对（读码，非实验）：

- 恢复入口已接到真实组合根：`plugin-lifecycle.ts:287` → `withSessionPresentation`（`node/session-presentation.ts:176-197`）把 `presentationRecovery` 交给 `host-runtime.ts:155-161`；`runtime-lifecycle.ts:22` 在运行时创建时就立即触发一次恢复；`presentation-recovery.ts:39-53` 对任务库中**所有**任务（含运行中）先修脚注，单任务失败不阻断后续。纠正帧经 `record()` 以 `delivery: both` 写入，已打开的会话也会实时收到同键替换。
- 计数与「已工作 N 秒 · 处理记录」只有一处来源：`TurnProcessSummary` 唯一调用点 `AppTranscript.tsx:746`，`count = processRows.length`；`processRows` 只经 `isProcessRow` 过滤，其余引用（`:655` 紧凑消息、`:737` 等待正文、`:926` 活跃判断）用的是同一个谓词，均已排除脚注。
- 「处理记录为空」的另一半（研究稿提到插件 `turn-footer` 界面读不到用量时返回 null）在脚注移出处理记录后不再影响处理记录：最坏情况是处理记录外那一格为空，不会出现「有入口、点开无内容」。

## 4. 残余风险（不构成本切片缺陷，如实记录）

1. **旧数据纠正前的窗口**：插件运行时启动到恢复跑完之间打开的旧会话，会短暂显示旧形态；若该会话此时不在宿主的在线会话表中，纠正帧不会实时推送，需重开会话才看到正确结果。恢复是异步、与会话打开无先后约束。影响仅限 `6632b0811` 之前的旧日志，且一次性自愈。
2. **已从任务库移除的任务**：恢复只遍历 `manager.repository.list()`，不在任务库里的旧任务脚注不会被纠正。
3. **插件停用**：插件未装或停用时恢复不跑，旧脚注按平台通用卡留在处理记录里。这与「平台不认识插件」的边界一致，平台不应为此加特判。
4. 回放末尾会多出一个由回放收场行构成的空助手段（`replay-s1` 的 `runStatus: ok` 行），与脚注无关，不在 P0-B 范围，未深究。

以上三点（1–3）若要处理，正确位置都在插件恢复端而非平台展示端；本切片不建议处理，以免夹带范围。

## 5. 建议改动清单

**无需产品修改，只补回归证据。** 不在 `AppTranscript.tsx` 再写一份脚注过滤；不删除日志事实。

现有用例（实测全绿：应用侧 3 条、插件侧 6 条）已覆盖：夹具脚注不进处理记录（`packages/topos-app/test/features/conversation/model/r29-process.test.tsx`）、旧脚注加纠正帧回放（同文件第 3 条）、恢复函数纠正与幂等（`packages/topos-plugin-external-agent/test/r29-turn-recovery.test.ts`）。缺口是：应用侧用的是夹具插件的手写帧且顺序为「工具在脚注前」，与真实生产顺序（脚注在 `input` 时先发）相反；没有一条用例从真实生产函数出发；实时运行中各时点没有断言；新数据恢复零追加没有断言。

要补的用例（测试 import 用 `@/` 别名；只断言 `data-*` 结构与计数，不断言文案与样式；不得在平台包测试中出现插件标识或领域词）：

| #   | 位置                                         | 用例                                                                                                                           | 断言                                                                                                                                                                                                | 变异思路（改坏 → 应变红）                                                                                                                   |
| --- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | 插件包 `test/node/`                          | 用 `createExternalSessionPresentation` + 收帧替身驱动一轮真实事件序列（同第 2 节）                                             | 键为 `turn:<instruction>` 的帧恰好 1 帧、`placement === 'footer'`、在第一帧工具之前、与工具同一 `runId`；`complete()` 不追加第二帧                                                                  | 删 `conversation-message.ts:27` 的 `placement`；在 `live-presentation.ts:82` 收尾处再发一次脚注；把 `:68` 的发帧挪到 `complete()`           |
| B2  | 插件包 `test/r29-turn-recovery.test.ts` 追加 | 对已带 `placement: footer` 与 `workspaceId` 的新数据跑 `restoreExternalTurnFooters`                                            | 追加次数 0                                                                                                                                                                                          | 删 `turn-footer-recovery.ts:49-51` 的 `continue` 分支（新数据也会被追加纠正帧）                                                             |
| B3  | 应用包 `r29-process.test.tsx` 追加           | 夹具帧改为**真实顺序**：状态占位 → 脚注 → 两个工具 → 正文定稿；分别在相位 `running` 的「工具开始后」与 `idle` 的「完成后」渲染 | 运行中：无处理记录入口，全页脚注 1、工具行数与已到达数一致；完成后：`data-process-count` = 工具数，处理记录内 `[data-row="view"]` 为 0、`[data-row="tool"]` = 工具数，全页 `[data-row="view"]` 为 1 | 删 `AppTranscript.tsx:886` 的 footer 排除（计数 +1、处理记录内脚注 1）；把 `:703` 的 footer 排除去掉（全页脚注 2）；删 `:751`（全页脚注 0） |
| B4  | 应用包同文件                                 | 同一组帧分别走实时（按 `runId` 日志簿）与回放（`replayEvents(..., { preserveRunScope: true })`）                               | 两条路径的处理记录计数、处理记录内工具数、全页脚注数三项相等                                                                                                                                        | 同 B3 的第一处变异，两路应同时变红；若只一路红说明两路判据分叉                                                                              |
| B5  | 应用包同文件，现有第 3 条加强                | 旧脚注（无 placement）+ 2 个工具 + 同键纠正帧回放；另跑一份「无纠正帧」对照                                                    | 有纠正：计数 = 2、处理记录内脚注 0；无纠正：计数 = 3、处理记录内脚注 1（对照组证明用例有区分力）                                                                                                    | 现有第 3 条无工具，纠正失败时也只是「出现计数 1 的入口」，加上工具后能区分「计数多 1」与「脚注被算进去」                                    |

说明：B3 的变异第一处即本次探针中「旧数据未纠正」组的形态（计数 4 vs 3、处理记录内脚注 1 vs 0），已在实验中观察到对应差异，预计能杀死；实施代理仍须按 CLAUDE.md 逐条实际改坏、记录变红条数、逐字节还原。平台侧用例继续用 `@fixture/runtime` 一类中性命名空间，不引用真实插件 id。
