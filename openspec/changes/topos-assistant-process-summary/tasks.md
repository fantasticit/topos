# 任务清单

## UX 前置

- [x] 建立独占 worktree 与任务分支。
- [x] 归档 S1 v1 UX 初稿与可编辑 HTML 源。
- [x] 在 design 与 spec 中记录状态、交互、响应式和验收映射。
- [x] 单独提交 UX 初稿与 spec，再开始界面实现。

未决问题：无。默认采用成功后收起、用户按需展开；未把该选择记录为“用户已确认”。

## 实现

- [x] Red：成功轮次在正文顶部出现摘要，过程默认收起，最终答复直接可见。
- [x] Red：运行中、等待输入、失败与取消轮次不错误收敛。
- [x] Green：实现轮次级过程分组、摘要与展开交互。
- [x] Refactor：状态与过程分类保持单一判据，控制复杂度与文件行数。
- [x] Wire：接入真实 `AssistantTurn` 渲染路径并覆盖历史回放。
- [x] 手工变异检验并逐字节还原。

## 对照验收

- [x] 亮色／暗色、常规／窄窗口、长文案、键盘与减少动态效果。
- [x] 运行 `impeccable detect`、相关测试、类型检查与 lint。
- [x] 记录实现截图与初稿偏差。

## S1-D · 完成摘要单边界

- [x] UX：归档 v2 亮色／暗色初稿，并在 design 与 spec 记录“仅保留下边界”。
- [x] 根因：`.toggle` 使用 `border-block`，同时生成了用户截图中的上下两条边界。
- [x] Green：摘要改为无通用边框，仅声明下边界；点击、键盘、展开与过程导轨不变。
- [x] 对照验收：亮色／暗色实渲确认顶部边界消失、下边界保留。
- [x] 验证：6 条行为回归、ESLint、Prettier、差异检查与 `impeccable detect`。
- [ ] 应用包类型检查：共享 `node_modules` 中的 `@topos/core` 协议类型落后于当前分支，且缺少
      可选的 `@nslide/sdk-react`，检查在既有轨迹／诊断代码处失败；本次只改 CSS，无新增类型错误面。

本项为纯视觉缺陷，按 `topos/no-presentation-assertion` 不新增边框、颜色或像素断言；Red 证据为
用户截图与修复前 `.toggle { border-block: … }` 的源码复现，行为回归继续守住交互契约。
手工变异把下边界恢复为双向边界后重新实渲，截图比较返回 `visual-mutation-detected`；随后已
逐字节还原为单下边界。

验证记录：

- 定向回归：6 个文件、35 条用例通过；新增行为文件 6 条覆盖成功、运行、待处理请求、失败与
  空过程。
- 全量回归：620 个测试文件中 618 个通过，共 4,285 条用例通过。其余 95 条失败全部来自两份
  与本改动无关的资产门禁：独占 worktree 中 94 个桌宠 WebP 仍是 Git LFS 指针；共享安装的
  `@nslide/sdk-react` 制品带有 2 份 `.js.map`，触发 1 条既有用例。中心工作区的同名桌宠资产
  已验证为真实 `RIFF/WEBP` 文件。
- 类型检查：`@topos/app` 通过。
- ESLint：本次界面源码与相关测试通过，零警告。
- 生产构建：`tsc -p tsconfig.build.json && vite build` 通过；Vite 仅报告既有大分块警告。
- `impeccable detect`：三个变更目标返回空问题集。
- 手工变异：把 `completedProcessRowsOf` 的返回值改为空数组，新增行为用例红 2 条；还原后
  `diff` 为空，SHA-256 与备份同为
  `fe8c34cbfd85ad51d56dda4ae288e8f3a04b20506523b9c12cfb7922ce1e8e5a`。
- 实现截图：亮色默认收起与暗色 480px 展开态均由真实 `TranscriptPane` 固定样例生成；无
  横向溢出，未连接真实后台服务。

## S1-E 发送新消息时的闪烁

- [x] 归档局部 UX 图 `assets/assistant-process-summary-commit-order-v1.png` 与 HTML 源，写入 design 与 spec。
- [x] Red：`turn-fold-commit-order.test.tsx` 走真实 reducer 与派发优先级，逐次提交记录上一轮；未修复时
      捕捉到一次 `{ summary: false, toolRows: 1 }`。
- [x] Green：`turnPhaseOf` 与 `turnRunClosed`，覆盖实时结算、回放记账结局、同块新运行、同运行迟到帧，
      以及运行中、排队、等待输入三档相位。
- [x] Wire：`TranscriptPane` 的块渲染处调用，无其他相位入口。
- [ ] 真机验收：在桌面端发送新消息录屏，确认上一轮不再闪烁。

裁决：用户 2026-10-30 决定不录屏、由用户例外推送。`ux/design-evidence` 与 `device-acceptance` 两条门禁判
fail，未修复；真机观感未验证。

过程记录：本修复先调查根因并同轮完成实现，局部图在实现收尾时绘制，属于补录；提交顺序为图在前、
实现在后，但这不代表图先于实现画出。

已知口子：

- 回放的结局按序号对齐（`historicalIndexesOf`）。运行数多于助手块数时，运行中的轮次可能拿到别的运行
  的结局而被判为已收场。未找到产线触发路径：每次运行都有用户帧。
- 回放块若混入其他运行标识的行，`turnRunClosed` 判为未收场，退回位置判定，发送新消息时仍会闪烁一次。
  方向是保守的，不会错收在跑的轮次；读码推断，未实测。
- 打开历史会话时 `useHistoryRuns` 先返回空数组，读码推断转录会先展开再收起。触发时机是打开会话，
  不是新消息，本修复不覆盖，未实测。
