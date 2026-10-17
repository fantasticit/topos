# 定时任务按任务放开只读网络取用

> 状态：**已经用户确认（2026-10-16）**。设计与 UX 初稿连同 design §6.3 五个未决问题均已由用户确认，裁决见 design §6.3；
> 已按 `tasks.md` 第 1–3 节实现，实现验收见 design §6.4。

## 为什么

`topos-prompt-hygiene-and-web-access` tasks 5.6 让标准模式下「声明只读 + `network` 目标 + 无越界 +
有人值守」的工具调用不再逐次询问，但**无人值守一律落回原有判定**：要么有任务预批准，要么
`no-channel` 拒。而定时任务今天构造的预批准是 `allowedViolations: []`（`plugin-automation` 的
`dispatch.ts` → `preapprovalOf`），`isTaskPreapproved` 又只按越界类别判——两件网页工具没有越界，
于是**定时任务里它们总是被拒**。「每天早上搜一遍行业新闻写成晨报」这类最典型的定时任务因此做不成。

用户裁决（2026-10-16）：**按任务勾选放开**。定时任务编辑处加一项「允许读取网页」，缺省关；
勾了的任务，它的无人值守预批准里才包含「只读网络取用」，标准模式下声明 `networkAccess: 'read'`
的工具对 `network` 目标才放行。没勾的维持现状。

## 改什么

1. **core（领域无关的审批策略）**：`UnattendedPreapproval` 新增一个维度 `networkAccess: 'none' | 'read'`
   （缺省 `'none'`，fail-closed 解析）。审批策略里那条「声明只读的网络取用」在**标准模式**下的放行
   条件，从「有人值守」放宽为「有人值守，**或**本次运行的预批准带 `networkAccess: 'read'`」。判据只看
   工具自报的 `networkAccess: 'read'` 与目标形状 `network`，不认识任何插件。严格模式不受影响。
2. **`@topos/plugin-automation`**：任务文档新增 `networkRead`（缺省 `false`）；编辑页「执行权限」一块
   里加一个开关；卡片与详情在「执行权限」那一格的值上并入；`preapprovalOf` 按它构造预批准。
   **这一项只能由用户在界面上（或手改自己的任务文件）打开，模型的工具改不了它。**
   模型经工具改写已开启任务的指令、工作区等时，这一项自动复位为关闭。
3. 不改 `@topos/host`、`@topos/cli`、`@topos/app`、`@topos/plugin-web` 的源码（核对见 design §5）。

## 不改什么

- 不新增协议事件、不新增决策来源枚举值、不抬协议次版本（理由见 design §4）。
- 不做按域名的允许清单（design §2.4「考虑过、没选」）。
- 不放开沙箱里命令的出网（`network.egress`，例如 `curl`）——那一类带着越界，不走这条路。

## UX 初稿

五屏、亮暗两套，见 `design.md` §6 与 `assets/`。
