# 任务

按依赖排序。**每一节做完都跑得通**，不是一次性大爆炸。

TDD 四段一律走完：Red → Green → Refactor → **Wire**。Wire 未完成不算完成——本仓
出过 `orphanJobsOf` 那种"有实现、有用例、有导出，全仓零调用者"的事故。

## 0. core 中性化（先做，它与其余各节无关，且最机械）

- [ ] 0.1 `security/types.ts`：`AutomationPreapproval` → `UnattendedPreapproval`
- [ ] 0.2 `security/approval.ts`：`parseAutomationPreapproval` → `parseUnattendedPreapproval`
- [ ] 0.3 `exec/sandbox.ts`：`narrowPolicyForAutomation` → `narrowPolicyForUnattended`
- [ ] 0.4 `security/index.ts` / `exec/index.ts` / `exec/policy.ts` 转出与引用跟改
- [ ] 0.5 host 侧引用跟改：`types.ts` / `host.ts` / `run-driver.ts` / `automation/dispatch.ts`
- [ ] 0.6 测试跟改：core `test/security/preapproval.test.ts`、host `test/automation/`
      两份（**文件名不改**）
- [ ] 0.7 注释里的措辞跟着中性化（「自动化」→「无人值守」），但**「执行权限」这个
      用户可见的词一个字不碰**（design §5 那条线）
- [ ] 0.8 `ExecPolicy.preapproval` 字段名**确认没改**

**验收**：`pnpm typecheck` 全绿；`rg 'AutomationPreapproval|parseAutomationPreapproval|narrowPolicyForAutomation'`
在 `packages/*/src` 与 `packages/*/test` 下零命中；行为用例一条都没动过。

## 1. 新包骨架

- [ ] 1.1 `packages/topos-plugin-automation/`：`package.json`（`.` + `./node` 两个
      入口 + `files` 含 `prompts`）、`tsconfig*.json`、`vitest.config.ts`、`.eslintrc`
      ——逐份对照 `@topos/plugin-memory` 抄，不自创
- [ ] 1.2 `pnpm-workspace` 与依赖接上，`pnpm install` 通过
- [ ] 1.3 空的 `src/index.ts` / `src/node/index.ts`，`pnpm build` 通过

## 2. 搬家（五个文件，内容不改）

- [ ] 2.1 `types.ts` / `schedule.ts` / `task-doc.ts` 进 `.` 入口
- [ ] 2.2 `store.ts` / `loop.ts` 进 `./node` 入口
- [ ] 2.3 两条接缝类型（dispatch / outcome）随 `loop.ts` 进插件包，**实现留在 host**
- [ ] 2.4 现有 `test/automation/` 那批用例跟着搬，**内容一个字节不改**
- [ ] 2.5 host 侧 `automation/dispatch.ts` / `outcome.ts` / `wiring.ts` /
      `automation-rpc.ts` 改成从新包 import
- [ ] 2.6 `main.ts` 的 `startScheduleLoop` 接线改 import 路径

**验收**：搬完之后 host 那批用例**一条不改仍然全绿**。这是搬家做没对唯一有说服力
的证据（design §1）。

**若 `.` 入口撞上 node-only 传递依赖**：把那一小块下沉到 `./node`，不要放弃两入口
切法（design §2）。

## 3. 能力块登记

- [ ] 3.1 `host-capabilities.ts` 加第十四块（`requires: []` + `pinned` 那句）
- [ ] 3.2 `run-wiring.ts` 装配跟上
- [ ] 3.3 用例：停用 automation 时 `automation.*` RPC 的行为是明确降级不是崩

## 4. 工具面（四件）

- [ ] 4.1 `automation_create`——schema 三选一变体，**cron 字符串写不进来**
- [ ] 4.2 `automation_list` / `automation_update` / `automation_delete`
- [ ] 4.3 `approvedMode` 缺省 `read-only`
- [ ] 4.4 `timeZone` 缺省补 `hostAutomationTimeZone()`
- [ ] 4.5 `taskId` 重名**直接失败要求换名**，不静默覆盖
- [ ] 4.6 回执携带调度器状态（走 `resolveSchedulerStatus`）
- [ ] 4.7 工具层校验的上下界与 `task-doc.ts` **是同一组数**——用例「模型存得进去的
      一定跑得起来」

## 5. 两句文案改对

- [ ] 5.1 `SCHEDULER_ABSENT` 重写：今天那句「当前版本尚未提供后台服务」**已经是
      假的**。三段式，「接下来做什么」指向 `topos daemon start`
- [ ] 5.2 与 `health/probe.ts` 共用常量那条约束继续成立——**只改那一处常量**
- [ ] 5.3 `types.ts` 的 `AUTOMATION_APPROVED_MODES` 与 `app/src/automation-draft.ts`
      两段已作废的裁决注释改写（design §3.7）

## 6. 提示词节

- [ ] 6.1 `prompts/58-automation.md`（选 58 的理由见 design §7），排序断言守住
- [ ] 6.2 四件内容一件不少（design §7）
- [ ] 6.3 `promptDir()` 导出 + 两个组合根各并入一次

## 7. 命令行

- [ ] 7.1 `runtime-plugin-wiring.ts` 加一支（工具 + 提示词），**不装 `startScheduleLoop`**
- [ ] 7.2 用例守住 7.1 后半句——这是"接线时少想一步就会犯"的那种错（design §4.1）
- [ ] 7.3 `commands/automation.ts`：`list` / `show` / `rm` / `enable` / `disable`
- [ ] 7.4 `args.ts` 动作闭集 + `EXIT_CODES` + `remedyText` 三段式，对齐 `topos daemon`
- [ ] 7.5 `list` 显示调度器状态
- [ ] 7.6 `--help` 里写明**没有 `add`**，以及要新建就跟模型说一句话

## 8. 桌面界面

- [ ] 8.1 `use-automation.ts` 读能力块开关（照 `use-mcp.ts`）
- [ ] 8.2 停用时那一页显示说明**而不是报错**，用例守住
- [ ] 8.3 `automation-draft.ts` 那份手写镜像声明换成从 `@topos/plugin-automation`
      引的真类型——**这一条是两入口切法的收益兑现处，不做等于白切**

## 9. 领域无关跳闸（硬要求）

- [ ] 9.1 新立 `test/domain-neutral.test.ts`，词表从 `@topos/plugin-wiki` 那份逐条
      搬来（含末尾出自 `@topos/cli` 的 `powerpoint`）
- [ ] 9.2 扫本包 `prompts/` 整棵；`src/` 不在范围内
- [ ] 9.3 **CLAUDE.md 那张表改成「六个面、七份用例」**，并把本份列进去

## 10. 变异检验

- [ ] 10.1 改坏"cron 堵死"，跑用例，记录红了几条，逐字节还原
- [ ] 10.2 改坏"缺省 read-only"，同上
- [ ] 10.3 杀不死如实说，并**把断言挪到有区分力的那一层**——不是放宽它

## 11. 收尾

- [ ] 11.1 `pnpm typecheck && pnpm test && pnpm lint` 全绿（先跑再下结论，
      走 `verification-before-completion`）
- [ ] 11.2 `rg 'automation' packages/topos-host/src --files-with-matches` 复核：
      剩下的应当只有 `dispatch` / `outcome` / `wiring` / `automation-rpc` / `control`
      / `main` / `host-capabilities` / `run-wiring`

## 已知口子

- **跨进程互斥没有解决**，靠"只有一个进程跑循环"绕开（design §9）。
- **命令行不会替用户起 daemon**，只会如实说它没在跑。
- **`.` 入口的浏览器安全性**只由"app 能编译过"证明，没有专门的用例守着它日后不
  退化。要守得住得有一条禁止 `node:` import 的静态检查，那不在本轮。
