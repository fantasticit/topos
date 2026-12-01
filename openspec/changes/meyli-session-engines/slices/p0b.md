# P0-B 回执：脚注卡与处理记录分离的回归用例

2026-12-01 · 实现代理 · 依据 `slices/p0b-diagnosis.md`（结论：四条路径已正确，无需产品修改，只补回归用例 B1–B5）。未提交。

## 1. 改动

**未改任何产品代码。** `git diff -- 'packages/*/src'` 为空；变异后四个产品文件的 `shasum` 与变异前逐字节一致（见 §3）。

| #   | 文件                                                                                               | 用例                                                                                                                                                                                           | 断言（只数结构与帧字段，不读文案与样式）                                                                                                                                                                                                                                                                             |
| --- | -------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | `packages/topos-plugin-external-agent/test/node/turn-footer-order.test.ts`（新，1 条）             | 用真实组合函数 `createExternalSessionPresentation` + 收帧替身，驱动一轮 Codex 事件：`input` → 两条 `commandExecution` 的 `item/started` 与完成 → 正文定稿 → `result(completed)` → `complete()` | 键 `turn:i1` 的帧在 `complete()` 前后都恰好 1 帧；`placement === 'footer'`；位于第一帧 `tool.*` 之前；与全部工具帧同一 `runId`；`delivery === 'both'`                                                                                                                                                                |
| B2  | `packages/topos-plugin-external-agent/test/r29-turn-recovery.test.ts`（追加 1 条）                 | 对已带 `placement: footer` 与 `workspaceId` 的新脚注跑 `restoreExternalTurnFooters`                                                                                                            | 纠正写入次数 0                                                                                                                                                                                                                                                                                                       |
| B3  | `packages/topos-app/test/features/conversation/model/r29-process-order.test.tsx`（新，第 1、2 条） | 按真实顺序构帧：状态占位 → 脚注 → 工具 1 开始/结束 → 工具 2 开始/结束 → 正文定稿 → 占位收尾；按运行一份日志簿实时 `applyFrame`                                                                 | 相位 `running` 下四个时点（脚注后、工具 1 开始后、工具 1 结束后、工具 2 结束后）：无 `[data-turn-process-summary]`，全页 `[data-row="view"]` 为 1，`[data-row="tool"]` 为 0/1/1/2；相位 `idle` 完成后：`data-process-count = 2`，处理记录内 `[data-row="tool"]` 2、`[data-row="view"]` 0，全页 `[data-row="view"]` 1 |
| B4  | 同上新文件第 3 条                                                                                  | 同一组帧分别走实时与历史回放（`replayEvents(..., { preserveRunScope: true })`）                                                                                                                | 回放计数为 2；两路的计数、处理记录内工具数、处理记录内卡片数、全页卡片数逐项相等                                                                                                                                                                                                                                     |
| B5  | 同上新文件第 4 条                                                                                  | 旧脚注（无 `placement`、无 `workspaceId`）+ 两个工具 + 同键纠正帧回放；另跑无纠正帧对照组                                                                                                      | 有纠正：计数 2、处理记录内卡片 0、全页卡片 1；无纠正：计数 3、处理记录内卡片 1（对照组证明用例能区分缺陷形态）                                                                                                                                                                                                       |

说明：

- B3–B5 放在新文件，而不是诊断建议的 `r29-process.test.tsx` 追加。原文件的三条用例保持不动，新文件只放真实顺序这一组，便于对照。B5 是新加的一条，没有改写原第 3 条。
- 平台侧用例只用 `@fixture/runtime` 中性命名空间，不出现插件 id 或领域词。测试 import 走 `@/` 别名，没有固定墙钟 sleep。
- 工具帧按协议类型 `ToolStartedEvent` / `ToolFinishedEvent` 构造（带 `kind`、`status`），与插件生产端发出的形状一致，类型检查通过。

## 2. 变异检验

每处改坏一次，跑两包相关用例（插件：`turn-footer-order` + `r29-turn-recovery`，共 5 条；应用：`r29-process-order` + `r29-process`，共 7 条），然后逐字节还原。

| 变异                                | 位置                                 | 变红  | 新用例里哪条红                                                              |
| ----------------------------------- | ------------------------------------ | ----- | --------------------------------------------------------------------------- |
| P1 删脚注的 `placement: 'footer'`   | `conversation-message.ts:27`         | 3 / 5 | B1、B2；另有既有恢复用例 1 条                                               |
| P2 收尾时再发一次脚注               | `live-presentation.ts:82` 后         | 1 / 5 | B1（`complete()` 后 2 帧）                                                  |
| P3 脚注从 `input` 挪到 `complete()` | `live-presentation.ts:68` → `:82` 后 | 1 / 5 | B1（`complete()` 前 0 帧）                                                  |
| P4 删恢复的「已正确就跳过」分支     | `turn-footer-recovery.ts:49-51`      | 2 / 5 | B2；另有既有恢复用例 1 条（幂等）                                           |
| A1 `isProcessRow` 不再排除 footer   | `AppTranscript.tsx:886`              | 6 / 7 | B3 完成态、B4、B5；既有 3 条全红。B3 运行中那条不红，符合预期：运行中不汇总 |
| A2 正文区不再排除 footer            | `AppTranscript.tsx:703`              | 3 / 7 | B3 运行中、B3 完成态、B5（全页卡片 2）；**既有 3 条全绿**                   |
| A3 删脚注区渲染                     | `AppTranscript.tsx:751`              | 3 / 7 | B3 运行中、B3 完成态、B5（全页卡片 0）；**既有 3 条全绿**                   |

工具帧改成协议形状后，A1–A3 又各跑了一遍，红的条数和用例与上表相同。

还原核对：变异前后四个产品文件的 `shasum` 一致。

- `AppTranscript.tsx`：`75113c6a…`
- `conversation-message.ts`：`5b6885e4…`
- `live-presentation.ts`：`1aba22f8…`
- `turn-footer-recovery.ts`：`6d27dfcf…`

杀不死的，如实记录：

- **B4 的「两路相等」那部分杀不死 A1–A3。** 这三处都在展示端，实时和回放共用同一谓词，两路一起错、一起变。A1 下两路都是计数 3，B4 是靠「回放计数为 2」那条绝对断言红的。专门让两路分叉的变异（只在回放链路改坏）这次没有做：那要改 core 的 `replayEvents` 或宿主的回放链，超出本切片范围。因此 B4 证明的是「当前两路结果一致」，不能保证将来出现只在一路生效的分叉时它能抓到。
- A2 与 A3 只有新用例能抓到，既有 3 条都不红。这正是本次补用例要填的缺口。

## 3. 检查

- 受影响 vitest：
  - 插件包 `turn-footer-order`、`r29-turn-recovery`、`conversation-message`、`file-notice-wire`：4 个文件 13 条，全绿
  - 应用包 `test/features/conversation/model/`：12 个文件 39 条，全绿
- 类型检查：两包 `tsc --noEmit` 都通过
- lint：三个改动的测试文件 `eslint --max-warnings=0` 通过
- `sumi run check`：`PASS check#r20261201152622580-5232fb tier=delta`，边界约定已确认。另有 5 条 info 级 `gov/protected-paths` 提示，指向 `control/` 与若干 `package.json`，都是本分支已有改动，不是本切片碰过的文件

## 4. 残余风险（沿用诊断 §4，本切片不处理）

1. 旧数据在恢复跑完之前有一个窗口：插件运行时刚启动、恢复还没跑完时打开的旧会话，会短暂显示旧形态。如果该会话当时不在宿主的在线会话表里，要重开会话才能看到纠正。
2. 已从任务库移除的任务，其旧脚注不会被纠正。
3. 插件停用时恢复不运行，旧脚注按平台通用卡留在处理记录里。这符合平台不认识插件的边界，平台侧不应加特判。
4. 回放末尾会多出一个由回放收场行构成的空助手段，与脚注无关，不在本切片范围。

第 1–3 条如果要处理，位置应在插件恢复端，不在平台展示端。
