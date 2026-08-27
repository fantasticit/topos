# 任务

## 1. 反解：从记录接回会话

- [x] 1.1 `automation/schedule.ts` 加 `windowStartOfKey`（幂等键 → 窗口起点）
- [x] 1.2 `automation/dispatch.ts` 加 `automationRefOfSessionId`（会话标识 → 任务 + 窗口）
      —— 两条都摆在**正向那个函数旁边**，判据是与它的往返，不是几个手写样例。
- [x] 1.3 `automation/store.ts` 加 `countRuns`（走 `EventStore.lastSeq`，不解析记录）

## 2. 宿主：清单与导出

- [x] 2.1 `session-logs.ts` 加 `listAllSessionEntries`（跨工作区、带创建时刻）
      与 `firstUserTextOf`（读到第一句就 `break`，截到 200 字符）
- [x] 2.2 `diagnostics/targets.ts`：两组清单，滤派生会话，坏配置也列，
      工作区打不开只记名
- [x] 2.3 `diagnostics/sessions.ts`：按选择读日志，带子会话，
      **"盘上没有"与"读出错"分成两句说明**
- [x] 2.4 `diagnostics/bundle.ts`：v2 包形状，`selection` 写进文件
- [x] 2.5 `diagnostics/export.ts`：落盘（`wx`，不覆盖）、揭示、回执报字节数
- [x] 2.6 `diagnostics-rpc.ts` 三条方法，`control.ts` 注册
- [x] 2.7 `control.ts` 的 `handleAsset` 切成 `asset-rpc.ts`（行数上限逼出来的，
      但也是这个文件本来就该有的形状）

## 3. 界面

- [x] 3.1 `diagnostics-commands.ts` / `diagnostics-view.ts`
- [x] 3.2 `DiagnosticsPickerModal.tsx`：两组、全选、筛选、未勾禁用导出
- [x] 3.3 `DiagnosticsExportSection.tsx` 取代 `AutomationExportSection.tsx`
- [x] 3.4 接线 `use-observability` / `settings-panel` / `AppSettings` / `DiagnosticsCenter`

## 4. 验证

- [x] 4.1 `test/diagnostics/targets.test.ts`（9 条）、`export.test.ts`（13 条）
- [x] 4.2 `test/diagnostics-export.test.tsx`（13 条）
- [x] 4.3 变异检验三次，各杀死一条且**只**杀死那一条：摘要改成读完整份日志 →
      「只读到第一句就收手」红；任务勾选过滤删掉 → 「没勾中的不进包」红；
      子会话收集删掉 → 「派出去的子会话一并带上」红。

## 已知口子

- **清单不含已归档的对话。** `listSessionEntries` 列的是盘上的日志目录，归档标记
  在别处（`isSessionArchived`）。用户归档过的那条对话挑不到，而他多半不记得自己
  归档过。要含的话得为每条会话多读一次归档状态，代价与清单长度成正比。
- **对话那一组没有分页。** 一台用了很久的机器上这里可能是几百行，全部一次性渲染。
  筛选框是现在唯一的缓解手段。真慢起来之前不做虚拟列表——先做等于替一个还没发生的
  情形猜一个阈值。
- **`diagnostics.targets` 与 `diagnostics.export` 各扫一遍盘。** 两次遍历之间盘上
  可能变（任务被删、对话被归档）。这不是竞态 bug：导出那一步对找不到的标识会在包里
  如实写一句「盘上找不到」，而那句话本身就是排障要的事实。
- **附件（blob）不进包。** 日志里是 locator 不是字节。收到包的人打不开那些附件。
