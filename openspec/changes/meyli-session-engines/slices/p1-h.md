# P1-h 回执：引擎会话的过程与文件、停止等原生结束、`insert` 兼容读入

2026-12-01 · 实现代理 · 工作区 `codex-ux6-engine-p1h`。依据 `specs/engine/boundary.md` 末条「按推荐补充裁决」，`slices/p1-fg.md` §9 前两条缺口与 T7 风险。未提交。路径相对仓库根。**未新增任何界面文字**。

## 0. 按推荐执行的取舍

| #   | 取舍                                                                                                                                 | 理由                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| H1  | 引擎会话接入对话投递任务的**同一台**呈现状态机（`live-presentation.ts`），判据集中在 `turnPresentationOf(task)` 一处                 | 不复制逻辑；引擎判据沿用既有 `isEngineProfile`（`provider-execution.ts` 已用同一判据）                                 |
| H2  | 引擎会话只呈现过程帧、脚注与文件，**不发具名发言帧**                                                                                 | 引擎会话的回复已由任务日志镜像成会话自己的 `assistant.message`；再发发言帧同一句会出现两次                             |
| H3  | 引擎会话的工具帧改由呈现状态机落盘并推送（`both`），`observeBound` 不再另推工具帧；思考与正文的实时增量仍由 `observeBound` 推        | 否则实时工具帧两份；召唤 / 同伴绑定（用户档案）保持原样只走 `observeBound`                                             |
| H4  | 用量入账（`run.model` / `run.settled`）仍只随对话任务                                                                                | 不在本次裁决范围；引擎会话至今没有入账，接上会改变用量面板数值，需另行决定                                             |
| H5  | 停止后的空闲由插件在 `waitTask`（运行时 `active.done`，即提供方 `run` 返回）之后按最新任务状态补报；停止期间又认领了新的一句则不补报 | `waitTask` 返回即原生回合确认结束或进程退出；Claude 常驻进程的中断语义（P2-4）不动——只改相位何时回空闲，不改中断怎么做 |
| H6  | 退役字段 `insert` 任意取值都读入后丢弃，其余字段照常校验                                                                             | 次版本增量兼容；退役字段不再有语义，不再校验其取值                                                                     |

## 1. 缺口定位（改前）

1. `packages/topos-plugin-external-agent/src/live-presentation.ts`：`observe` / `complete` 开头 `task.delivery !== 'conversation'` 直接返回——引擎会话的任务没有 `delivery`，过程帧、脚注、文件入库全部跳过。
2. `packages/topos-plugin-external-agent/src/node/session-input/bound-session.ts` `observeBound`：引擎会话的工具帧只以 `delivery: 'live'` 推送，不落盘，刷新后处理记录为空。
3. 同文件 `observeBound`：`manager.cancel` 把任务存成 `cancelled` 即通知，相位当场回 `idle`；`stopSession` 虽然 `waitTask`，但等完什么也不做。
4. `packages/topos-plugin-contract/src/mention-source-declaration.ts`：`insert` 不在已知字段表里，按「未知字段」整份拒收。

## 2. 改动

| 文件                                                                           | 内容                                                                                                                                                                              |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/topos-plugin-external-agent/src/live-presentation.ts`                | 新增 `turnPresentationOf`（`speech` / `process` / 不呈现）；轮次视图带 `mode`；`process` 模式下正文只收文件不发帧、收尾不出发言帧、不入账                                         |
| `packages/topos-plugin-external-agent/src/node/session-input/bound-session.ts` | 抽出 `toolFrames`：由呈现状态机负责的任务不再实时另推工具帧；停止期间（`stops` 有这条会话）不报空闲；`stopSession` 在 `waitTask` 之后按最新任务补报一次（停止期间有新认领则跳过） |
| `packages/topos-plugin-contract/src/mention-source-declaration.ts`             | `RETIRED_KEYS = ['insert']`：读入并丢弃，不计入未知字段                                                                                                                           |

## 3. 用例（先红后绿）

| 文件                                                                                                      | 条数 | 先红                                                  | 覆盖                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/topos-plugin-external-agent/test/node/engine-session-presentation.test.ts`（新）                | 2    | 1（第 2 条是对照，改前即绿）                          | 真实组合函数 `createExternalSessionPresentation` 驱动引擎任务一轮：工具帧 `both`；脚注每轮 1 帧、`placement: footer`、先于工具、与工具同一 `runId`（P0-B 不回退）；无发言帧；写入文件与正文链接文件都交入库；用户档案的绑定不经这条呈现                |
| `packages/topos-plugin-external-agent/test/node/session-input/bound-session.test.ts`（改 + 加 1）         | +1   | —（随实现补）                                         | 夹具补上档案标识（缺省为用户档案，原 10 条语义不变）；引擎会话的实时通道只推思考、不推工具帧                                                                                                                                                           |
| `packages/topos-plugin-acceptance/test/host/external-engine-files-wire.test.ts`（新，迁回 P1-g 删的三条） | 3    | 3                                                     | 真实宿主 + `engineSubmit`：执行中工具过程与入库先到、相位仍为运行中；实时工具帧只 1 份；**历史回放**折成转录后工具行 1、文件行指向资料库条目、脚注行 1 且单列、无具名发言行、回复正文只 1 行；只有正文链接也入库；资料库缺席时降级为一条提示、无入库帧 |
| `packages/topos-plugin-acceptance/test/host/external-session-input/external-conversation.test.ts`（加 1） | 1    | 1（两次运行均红：`expected 'idle' not to be 'idle'`） | 恢复 P1-g 删除的「停止后等进程退出再结算」语义，改从引擎入口：按停 → 任务 `cancelled` 且外部程序已被要求停止时相位仍非空闲 → 放行退出闸门 → 回空闲。判据挂在「已被要求停止」这一时点（它晚于取消落盘），不用固定 sleep；连跑 5 次全绿                  |
| `packages/topos-plugin-contract/test/mention-source-declaration.test.ts`（改）                            | 1    | 1                                                     | 退役字段 `insert` 读入后不出现在解析结果，其余字段（越权 `list`、未知字段）仍整份拒收；删掉原「收件人型落点整份拒收」一行                                                                                                                              |
| `packages/topos-plugin-acceptance/test/host/external-file-library-wire.test.ts`（只改文件头注释）         | —    | —                                                     | 注释指向迁回的新文件                                                                                                                                                                                                                                   |

## 4. 变异检验（改坏 → 跑 → 记录 → 用 Edit 逐字节还原，`git diff` 核对无残留）

| #   | 改坏哪里                                                      | 变红                                                                                  |
| --- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| M1  | `turnPresentationOf` 对引擎档案返回不呈现（即改前行为）       | 插件 1（engine-session-presentation 主条）+ 验收 3（external-engine-files-wire 全部） |
| M2  | `recordText` 的 `process` 早退分支失效（引擎会话照发发言帧）  | 插件 1（无发言帧）+ 验收 1（具名发言行非空）                                          |
| M3  | `toolFrames` 不再跳过由呈现状态机负责的任务（实时工具帧双份） | 验收 1（实时 `tool.started` 2 份）；插件新加的那条也针对此处                          |
| M4  | `observeBound` 去掉「停止期间不报空闲」                       | 验收 1（停止用例：`expected 'idle' not to be 'idle'`）                                |
| M5  | `stopSession` 等完不补报相位                                  | 验收 1（停止用例：放行后 10 秒内不回空闲）                                            |
| M6  | 退役字段表不生效                                              | 契约 1                                                                                |

6 处全部杀死并还原。

## 5. 运行结果

| 范围                                                                                                                                                                            | 结果                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 插件整包 vitest                                                                                                                                                                 | 150 文件 / 812 通过，3 跳过（原有）                                                                                                                                                                                                                                                         |
| topos-plugin-contract 整包                                                                                                                                                      | 33 文件 / 350 通过                                                                                                                                                                                                                                                                          |
| topos-app `test/features/conversation`                                                                                                                                          | 32 文件 / 133 通过                                                                                                                                                                                                                                                                          |
| 验收：`test/host/external-session-input`、`external-*`、`team-*`、`summon-*`、`companions-session-wire`、`derived-session-wire`、`work-executors-wire`（先构建了相关插件 dist） | 32 文件 / 88 通过、3 红。红的两处都不在本切片触及的路径：`external-agent-control-wire` 2 条是方法表多出一个 control（24 对 23，本切片未加 control）；`external-file-references` 1 条是提示词里找不到 `"path":` 字段（输入引用拼装，本切片未碰）。**未在干净主干上复跑确认是基线**，如实记录 |
| 插件边界门禁（acceptance `test/package`，49 文件）                                                                                                                              | 241 全过                                                                                                                                                                                                                                                                                    |
| `tsc --noEmit`                                                                                                                                                                  | 插件、契约通过；验收包的报错全部在未构建 dist 的无关文件（automation / image / web / document-render），本切片三个验收文件无报错                                                                                                                                                            |
| ESLint `--max-warnings=0` 与 Prettier（全部改动文件）                                                                                                                           | 通过（新验收文件的排版由 `prettier --write` 调整过一次，内容未变）                                                                                                                                                                                                                          |
| `sumi run check`                                                                                                                                                                | PASS（tier=delta），5 条 info 都是本分支已有的 control 变更                                                                                                                                                                                                                                 |

## 6. 合并 P3-D 后的补充

- `bound-session.ts` 冲突按两套语义合并：卡停着时任务通知不把相位改回运行中（P3-D）；停止期间不报空闲、回合结束后补报（本切片）。
- 新增 `packages/topos-plugin-external-agent/test/node/session-input/stop-while-asking.test.ts`：卡停着时按停止 → 卡被撤回 → 回合结束前不出空闲 → 结束后恰好一次空闲且不再被改回运行中。变异：去掉「停止期间不报空闲」得到相位序列 `idle → running`（卡收起把空闲改回运行中）而变红；去掉「卡停着不改相位」也变红。均已还原。
- 上文 §5 记的三条验收红已修：`external-agent-control-wire` 期望表补上 P2-10 新增的真实 control `external-agent.engines.claude.quota`；`external-file-references` 不是产品回归——引用副本完整交付，只是引擎会话首轮经上下文包交付、引用在 `instruction` 字段里多转义一层，用例改为先解析上下文包取出本轮指令再取路径，仍核对副本内容与稳定性。
- 合并后：插件整包 155 文件 / 859 通过（3 跳过）；契约 350 通过；验收会话、交接、文件库相关与边界门禁 81 文件 / 332 全过；插件类型检查通过；`sumi run check` PASS。

## 7. 已知口子

- **引擎会话的用量不入会话账本**（H4）：与改前相同，另立决定。
- **崩溃恢复仍只补对话任务**：`presentation-recovery.ts` 的 `shouldRestore` 仍限对话投递（恢复会补思考发言帧，引擎会话不适用）。宿主在引擎会话执行中崩溃时，已落盘的过程帧还在，但未收尾的工具不会被补成终态、正文里的文件不会补入库。脚注纠正（`restoreFooters`）本来就对全部任务运行。
- **思考过程仍只实时推送**：引擎会话的推理增量由 `observeBound` 以 `live` 推，不落盘（改前即如此，本裁决只要求执行过程帧）。
- **停止只覆盖「按停」入口**：从任务列表直接取消（`external-agent.cancel`）仍是取消即回空闲。
- 停止补报依赖 `waitTask` 返回；外部程序若无视中断且停不掉，相位会一直停在运行中，直到进程监督方的终止生效。
- `insert` 取任意值都被丢弃，不再校验取值（H6）。
