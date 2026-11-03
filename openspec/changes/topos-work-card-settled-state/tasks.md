# 任务

## 2026-11-02 续作

- [x] 用户裁决写入 design：目标是本轮过程摘要；成功轮次的待办、受阻项保持原状态；运行结束取消后台作业并写回 `cancelled`。S1-d 已按裁决替代。
- [x] 独立审查纠错：上一版所谓错误级 notice 为协议不可达帧，不能据此认定截图根因；已撤掉该用例和结论。真实日志回放的各项收纳前提均满足，截图实时阻断判据未能从持久日志确认，详见 diagnosis「真实日志回放」。
- [x] App 生产可达帧 Red：`run.finished(ok)` 后 `error(topos.host.run-failed)` 原实现误收纳，1 红；Green 后运行级错误保持直接可见、过程不收纳，失败工具但整轮成功的对照仍收纳。
- [x] 工作项真实运行附件 Red：结束时取消作业后仍为 `in_progress`，1 红；Green 后断言 `cancelled`，并检查清单卡、活动行终态帧。
- [x] 最小实现：仅协议 `error` 事件标记运行级错误；作业结算用不受 `run.signal` 限制但仍受执行体作用域保护的存储出口，保留 attempt 条件写与 jobs→scope→notices 关闭顺序。
- [x] 续作变异检验：删除整个 `hasRunError` 判据，App 定向 12 条中 1 红；撤掉作业结算的独立出口，工作项定向 3 条中 1 红。两处均从临时备份逐字节还原，`cmp` 相同；SHA-256 分别为 `246212c2032c7969a5163bb7ab7b999036b9eacf8865b1861996597131092298`、`e540966a6b97e6290e7c244f3dfa059e8a2fcfd0c4858a411e91ad4a842dd31e`。
- [x] 续作验证（2026-11-02）：`@topos/plugin-work` 56 文件、742 条通过（随后修正测试 mock 的 TypeScript 返回类型，定向 2 文件、8 条复跑通过）；`@topos/app` 相关 6 文件、58 条通过；两个包的 typecheck、lint 均通过；Sumi `run check` 返回 `PASS check#r20261103033130338-cd67d4 tier=delta`。工作项 typecheck 首跑发现新测试 mock 错误返回数字，修正后复跑通过。
- [x] `stalled-runtime.test.ts` 删除依赖 microtask 数量的中途断言，改为核对回滚写入先于执行体释放。

本次沿用已确认的 S1-f 过程摘要与 S1-e 终态画面，复用既有组件和状态标记；不需新 UX 初稿。原 S1-d 的跨运行旋转画面与 S2-b 中后台作业保持运行的旧画面已由用户新裁决废止，design/spec 已改写。未新增标题、样式、交互或状态标记。

- [x] 诊断：卡头判据只看工作项状态，运行收场无人重发（诊断记录在主会话，结论摘入 proposal）。
- [x] UX 初稿 S1 v1（亮 / 暗 PNG + 可编辑源 `assets/prototype.html`、`assets/render-ux.mjs`），单独提交，早于实现；用户已确认（2026-10-30），确认时追加裁决 5（活动面板同一判据）、裁决 6（新一轮起跑即重算）。
- [x] Red：插件单元（`test/display/work-card-settled.test.ts` 5 条全红；`work-card-settle-wiring.test.ts` 1 条红）。
- [x] Red：验收 `work-cards-wire` 改期望 + 正常结束 / 用户停止两条集成用例（3 条全红，期望 `list-checks`、实得 `circle-notch`）。
- [x] Red：App 轮次收纳只认 `running` 标记（`plugin-card-activity-turn.test.tsx` 新增 2 条，1 条红）。
- [x] Green / Wire：`presentation.ts` 判据、`presenter.ts` 收场重发、`agent-extension.ts`（自 `runtime.ts` 拆出，行数上限）总装 `settle`、`AppTranscript.tsx` 收纳判据。
- [x] 变异检验四项（结果见 PR / 交接）。
- [x] 裁决 5：活动行与清单卡条目共用 `itemShapeOf`；活着翻转时连活动行一起重发（Red：插件单元 1 红、验收 2 红；变异「活动行改回读原始状态」插件 1 红、验收 3 红）。
- [x] 裁决 6：`workAgentExtension` 的 `prepare` 起跑即记活着并重发（Red：插件单元 2 红、接线 1 红、验收 1 红）。
      插件公共 API 已有与 `settle` 对称的起跑时机（`AgentInstallation.prepare`），无需替代做法，平台未改。
- [x] 根因补记：presenter 的会话状态原按**会话上下文对象**记，而宿主每一轮都 `openSessionContext` 新开一个对象，
      真实 Host 里每一轮都是空状态——上一轮的卡在新一轮既不会被重发，也不会被接着更新（文件头写的「跨运行归属」在宿主里
      从未成立）。验收用例第一次实现后仍红（`expected [] to include 'circle-notch'`）即因此。改为按「工作区对象 + 会话标识」记
      （宿主按工作区缓存上下文）。变异「改回按会话对象记」：插件 1 红、验收 1 红。
- [x] 变异「去掉起跑重算」：插件接线用例 1 红；**验收 0 红**——真实 Host 第二轮在 `run.started` 之前另有一次读工作项存储
      （发布器的基线帧），经发布兜底同样记活并重发，界面观察不出差别。区分力在插件接线层（`createAgent` 不带每步注入与回收）。
- [x] UX 初稿 v2（S1-g 与 S2 活动面板，亮 / 暗 PNG 重渲 + `assets/prototype.html` 可编辑源），按用户 2026-10-30 裁决落图，用户已于 2026-10-31 确认；
      单独提交，早于第三棒的界面相关改动。**如实记录：活动面板活动行的实现（第二棒 5e2fac970）早于这一帧初稿**——
      裁决 5 当时只在 design 里写了文字，没有画面，评审 ux/design-evidence 据此判 fail；v2 是补画，不是事前设计。
- [x] 第三棒（评审修订）：
  - 判据改为只有 `self` 看本会话运行（`presentation.ts` 的 `executing`）；Red：插件单元 2 红（扩展执行者活动行、用户项）。
    变异「退回只豁免作业」：插件 2 红。
  - core：`prepare` / `settle` 成对、`settle` 彼此隔离汇总上抛（`agent-extensions.ts` 的 `failStart` / `settleEach` / `abandon`，
    `agent.ts` 的 `start`）；插件代守卫内层 `prepare` 成功后代失效时先收场内层。Red：core 新用例 6 红 1 绿（对照）、
    守卫 1 红、工作项接线 2 红（另 1 条为兜底去除）。变异：prepare 不回滚 core 2 / 插件 1；settle 不隔离 core 2 / 插件 1；
    不 `abandon` core 2 / 插件 1（补「认领源合成失败」接线用例后；补之前插件 0 红）；守卫不收场 runtime 1。
  - 去掉发布 / 换焦点顺带记活与「已收场集合」；Red：插件 2 红。变异「发布兜底记活」插件 3 红。删去用例「已收场的运行再报起跑
    不复活」——起跑总在收场之前，这一顺序在真实路径上不会出现，去掉兜底后它不再成立也不需要成立。
  - 会话状态有界（`SESSION_STATE_LIMIT`，最近使用，活着的不淘汰）；变异：不淘汰 1 红、淘汰不看活着 1 红、命中不刷新 1 红
    （补「按最近使用」用例后；补之前 0 红）。
  - 整理：`messageOf` 收进 `error-message.ts`（四处重复；另两处第四棒补齐）；`presenter.ts` 的 `running` / `live` 改名 `live` / `rows`；
    `workCardDisplayOf` 的 `live` 改必传；`focus` 不再收运行标识。
- [x] 第四棒（评审修订）：
  - 平台包（core、app、plugin-runtime 的 src 与 test）注释不再引用本 change 名（名字里含插件词），改写成机制描述；
    `agent.ts` 起跑那一刀「今天只有一条：收孤儿」的过时注释改为不认识任何一条贡献方。
  - core 两条汇总错误改成用户读得懂、带下一步的措辞，内部细节在 `errors` / `cause`。Red：core 2 红（消息不含内部机制词、
    起跑错误作为 `cause`）。变异：文案改回内部词 core composition 2 红；去掉 `cause` 1 红。
  - 工作项扩展 `prepare` 半途失败自己撤销记活（`undoBegin`，理由见 design「第四棒」）。Red：接线 1 红
    （`expected 'circle-notch' to be 'list-checks'`）。变异：不撤销 插件全量 1 红；撤销时发帧错误外抛（顶替原错误）
    补「原错误上抛」断言前 0 红、补后 1 红。
  - `failStart` 末尾为类型兜底的不可达 `throw` 去掉：`combine` 首项单列、返回要抛的错误，调用处直接 `throw`。
  - `settle.ts` / `stalled-dispatch.ts` 残留的两份 `messageOf` 改为复用 `error-message.ts`。
- [ ] 真机验收截图（亮 / 暗 / 窄窗，注明构建短 SHA）——本次未做，需在桌面端真机补拍。

## 未决

- 后台作业项在运行结束后收场时，收场写入经那一次运行的存储发帧；运行已结束后这条帧能否到达界面未核实
  （既有问题，不由本次引入）。若到不了，作业项的卡头会一直转到下一次有人动它。

- 截图当时的在线帧未保存在会话日志中；历史回放不受任何收纳判据阻挡。需用户提供该轮在线帧诊断导出或可复现环境，才能确认截图实时界面具体被哪条判据阻挡。

- ~~活动面板里停在进行中的本会话项仍显示「运行中」~~：用户 2026-10-30 裁决 5 一并处理，见上方任务。
