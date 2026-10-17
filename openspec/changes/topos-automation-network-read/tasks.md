# 任务：定时任务按任务放开只读网络取用

> 状态：**初稿，待用户确认**（2026-10-16）。第 0 节已完成；第 1 节起**在用户确认之前不开工**。
> 用户确认时若改了任何一条裁决（design §6.3 的四个未决问题），先改 design / spec / 图，再开工。

## 0. 设计与 UX 初稿（本 PR，分支 `docs/automation-network-read-draft`）

- [x] 0.1 核对现状：`UnattendedPreapproval` / `parseUnattendedPreapproval` / `isPreapprovalAllowed` /
      `applyPreapproval` / `NEVER_PREAPPROVABLE_VIOLATION_KINDS`、`declaredNetworkRead`、`effectiveViolationOf`、
      `isTaskPreapproved`（宿主）、`preapprovalOf`（插件）、闸门经 `composition/agent.ts` 携带预批准（design §0）
- [x] 0.2 design：core 表达（§1）、插件存储与界面（§2）、风险与残余风险（§3）、兼容与协议（§4）、两个组合根（§5）
- [x] 0.3 UX 初稿 v1：`assets/network-read-v1.html` + `assets/render-network-read.mjs`，五屏九张 PNG（亮暗各一套，
      窄窗口亮色一张），配色只取真实 `tokens.css`；内嵌于 design §6 与 spec
- [x] 0.4 spec：`specs/automation-network-read/spec.md`，标明「初稿，待用户确认」
- [x] 0.5 在 `topos-prompt-hygiene-and-web-access/tasks.md`「后续」那一条加指向本 change
- [ ] 0.6 **用户确认** design §6.3 的四个未决问题（严格模式仍拒、文案、卡片显示方式、模型工具不能开启）

## 1. core（领域无关，确认后开工）

- [ ] 1.1 Red：`test/security/preapproval.test.ts` 补「缺 `networkAccess` → `'none'`」「`'read'` 原样」「非法值整份拒，
      码为 `MALFORMED_PREAPPROVAL`」三条；既有 `as UnattendedPreapproval` 伪造处补这一格
- [ ] 1.2 Green：`types.ts` 加格、`approval.ts` 的 `parseUnattendedPreapproval` 解析；注释更新「品牌拦不住展开」那段
- [ ] 1.3 Red：`test/security/network-read-policy.test.ts` 补 spec「标准模式下按预批准放行」七个场景（假工具声明只读，
      不引任何插件）；来源 `task-preapproval` / 成因 `preapproved` 要断言在结构化字段上，不断言文案
- [ ] 1.4 Green：`ApprovalPolicyInput.unattendedNetworkRead`、`declaredNetworkRead` 放宽、无人值守放行时来源
      `task-preapproval`；`approval-authorization.ts` 从 `options.preapproval` 取值交给 `prepareApprovalPolicy`
- [ ] 1.5 Wire：经 `composition/agent.ts` 的闸门端到端用例（带预批准的运行里假工具被放行），证明不需要宿主改动
- [ ] 1.6 领域无关跳闸：core 改动与用例里不出现插件 id、`web`、定时任务等领域词（既有守卫跑绿即可，不改守卫）
- [ ] 1.7 变异检验（记录红了几条后逐字节还原）：去掉 `|| input.unattendedNetworkRead` → 应红；把放宽写到严格分支
      之前 → 「严格模式不受影响」应红；解析把非法值当 `'none'` → 应红；放行来源写回 `mode-policy` → 应红

## 2. `@topos/plugin-automation`（确认后开工）

- [ ] 2.1 `types.ts` / `task-doc.ts`：`networkRead` 解析（缺省 `false`、非布尔判坏）、`documentOf` 仅为真时写出；
      用例覆盖旧文档、坏值、往返
- [ ] 2.2 `dispatch.ts` 的 `preapprovalOf` 按它构造 `networkAccess`；用例断言两种取值
- [ ] 2.3 工具：schema 与 `BODY_FIELDS` 不收这一格（入参带它即参数错误）；`automation_update` 保留盘上值
      （`previousFieldsOf` 路径）；描述加「需要读取网页时请用户到编辑页开启」；`receipt.ts` 注明
- [ ] 2.4 `cli-format.ts`（`automation show`）注明
- [ ] 2.5 界面（**确认后、按已确认的图实现**）：`automation-draft.ts` 草稿字段与两头转换、`automation-commands.ts`
      回执解析、`AutomationSettings.tsx` 在「执行权限」块加 `SwitchRow`、`approvedModeLabelOf` 收两格供卡片与详情共用
- [ ] 2.6 界面行为用例：缺省为关、拨开后保存载荷带 `networkRead: true`、回执刷新后仍为开、关时卡片无新增节点
      （结构断言，不断言文案与颜色）
- [ ] 2.7 变异检验：`preapprovalOf` 恒给 `'none'` → 端到端应红；`automation_update` 不保留 → 应红；
      `documentOf` 漏写 → 往返应红

## 3. 验收（确认后）

- [ ] 3.1 `topos-plugin-acceptance` 宿主侧：一条 `networkRead: true` 的任务在标准模式下到点运行，声明只读的网络工具
      被放行且会话里有「任务预批准」审批记录；`networkRead: false` 的同一任务被 `no-channel` 拒；严格模式下被拒
- [ ] 3.2 命令行侧：确认 `@topos/cli` 源码零改动、既有用例全绿（design §5）
- [ ] 3.3 核对外部 MCP 工具不会透传 `networkAccess`（design §3.3 第二条），结论写回本节
- [ ] 3.4 界面实现验收截图（标「实现验收」）与 S-ANR-1～5 逐项对照：亮 / 暗、430px 窄窗口、键盘 Tab 与读屏；偏差写明原因
- [ ] 3.5 `topos-prompt-hygiene-and-web-access/tasks.md` 那条后续勾掉并指回本 change

## 已知口子（本 change 不处理）

- `taskPreapproved`（越界类别那一条）排在模式判断之前，严格模式下也会放行；今天恒为空表，无实际后果（design §1.4）
- 没开这一项的任务调用网页工具被拒时，用户看到的是 core 的通用 `no-channel` 文字（指向「安全中心 → 审批规则」），
  不会指向这个开关；插件今天拿不到具体的拒绝成因去补一句
- 按域名的允许清单未做（design §2.4）
