---
inclusion: always
---

# TDD 工作流（AI 执行指令）

当进行功能开发或 bugfix 时，必须遵循 Red → Green → Refactor → Wire 流程。这不是建议，是强制要求。

## 执行顺序

0. 涉及界面的修改先执行 `ux-design-workflow.md`：产出 UX 初稿图片，在对应 change 的
   design/spec 中记录交互与行为验收，并在 tasks 中记录就绪状态，再开始下面的界面 TDD。
   关键交互未决时先确认；不以实现截图冒充初稿。

1. Red：先写失败的测试
   - 功能开发：根据需求写测试用例，描述期望行为
   - Bugfix：先写能复现 bug 的测试用例
   - 运行测试，确认测试失败（证明测试有效）
   - 一次只写一个测试，不要批量写

2. Green：最小实现让测试通过
   - 只写刚好让当前测试通过的代码
   - 不要过度设计，不要实现测试没要求的功能
   - 运行测试，确认通过

3. Refactor：在测试保护下重构
   - 改善代码结构、消除重复、提升可读性
   - 每次小步重构后运行测试，确保没有破坏行为
   - 完成后回到 Red，写下一个测试

4. Wire：把新代码接进产线 + 退役旧路径（强制）
   - Vitest 单元测试全绿 ≠ 功能在产线生效。新组件如果没有真实调用方，旧组件如果没显式退役，代码就只是堆在仓库里，旧路径继续跑生产。
   - 完成 Refactor 之后、声明任务完成之前，必须额外做三件事：
     1. **接入调用方**：在产线代码路径里（controller / gateway / hook / service）显式 import + 调用新组件，产生可被 grep 追踪的引用。`new XxxBridge` / `xxxService.method(...)` 必须出现在**非测试文件**里。
     2. **退役旧路径**：列出新组件取代的旧符号 / 旧文件 / 旧字段，同 PR 删除，或写下后续删除 PR 编号。不允许"两套并存等以后清"。
     3. **真实环境冒烟**：启动真实 backend + 真实 frontend（或 supertest + 真实 PG），触发可观测行为（写一行 / 点展开 / WS 重连），断言新路径产生预期 side effect（DB 落行 / 前端 redrawRow / network panel 出现新消息）。
   - 接入产线（产生产线引用）+ 退役旧路径（同 PR 删除或记录后续删除 PR 编号）两步都做完，功能才算完成；任一缺失都不算。

## 禁止行为

- ❌ 先写实现再补测试
- ❌ 一次写完所有测试再实现
- ❌ 在 Green 阶段做重构
- ❌ 在 Refactor 阶段添加新功能
- ❌ 跳过 Red 阶段直接写实现代码
- ❌ "新组件 + 单元测试全绿" 就标完成，产线引用为 0
- ❌ "WS gateway 增 xxx 消息类型" 但 emit 路径仍发旧消息
- ❌ "前端新建 XxxBridge" 但 `grep "new XxxBridge"` 在 src 下 0 命中（只在 test 里）
- ❌ 单元测试手动构造跨边界消息（WS payload / API request）替代真实端到端验证

## Wire 阶段 grep 自检

PR 收尾前必须自查（命令模板，按实际符号替换）：

```bash
# 1. 新东西至少有一个产线引用（**不是只有测试在用**）
grep -rn "reclaimOrphanJobs" packages/*/src --include="*.ts" --include="*.tsx" \
  | grep -v ".test.ts"
# 期望：≥ 1 行命中（非测试文件）。这条抓的正是"写完了但没人调"——
# 本仓库真的出现过：orphanJobsOf 有实现、有用例、有导出，全仓零调用者。

# 2. 旧路径已下线
grep -rn "spillText" packages/*/src --include="*.ts" | grep -v ".test.ts"
# 期望：0 命中
```

任一项不符合，PR 不算完成。

## 测试规范

测试框架（Vitest）、文件位置（`test/` 子目录镜像 `src/`）、命名（`*.test.ts`）、`@/` 别名 import 等规范见 `coding-standards.md` 第 2 节。运行：在对应包目录下 `npx vitest run <路径>`。

## 测试质量要求（禁止垃圾测试）

AI 写测试时必须遵循以下原则：

1. 每个测试必须验证一个有意义的业务行为，而不是验证实现细节
   - ✅ `should reject drag into uncategorized column when field is required`
   - ❌ `should be defined`
   - ❌ `should return default value`
   - ❌ `should call function with correct arguments`（除非调用本身就是业务行为）

2. 测试名称必须描述业务场景，不是代码结构
   - ✅ `should merge global filter with widget filter using AND`
   - ❌ `should call mergeFilters`

3. 禁止写以下类型的无效测试：
   - 仅验证对象存在（`toBeDefined`）
   - 仅验证默认值
   - 仅验证 mock 被调用（除非调用本身是核心行为，如发送事件）
   - 重复验证同一逻辑的多个变体（如测了 1 个边界值就够了，不要测 10 个）

4. 每个 describe 块不超过 10 个 it，超过说明粒度太粗需要拆分
5. 优先写能捕获回归的测试，而不是追求覆盖率数字

### 别测表现层，要测行为（针对"测了文案/颜色却漏了逻辑"）

实践教训：AI 容易写一堆「断言文案对不对、CSS 颜色对不对」的测试，覆盖率好看，但真实业务交互逻辑没有断言守住，逻辑一改就错而测试照绿。硬性要求：

- **禁止在单元测试里断言静态文案字符串、CSS 颜色 / 类名、像素布局**等表现层细节（视觉回归交给 `visual-diff`，不在单测里测）。这类断言不约束行为，是噪音之源。
  - ❌ `expect(btn.textContent).toBe('确定')` / `expect(el).toHaveStyle('color: #1677ff')`
  - ✅ `expect(onConfirm).toHaveBeenCalledWith({ slot: 'accent1' })`（点击后真实发生了什么）
  - **已机检**：`toHaveStyle` / `toHaveClass` / `toHaveTextContent` 由 `topos/no-presentation-assertion` 在两个包硬 `error` 拦截；整条全弱断言由 `topos/no-weak-test` 拦截。`expect(x.textContent).toBe(...)` 这类断言动态计算值的仍靠人审（机检易误报，刻意不纳入）。详见 `coding-standards.md` §1.7「测试质量 lint」。
- **交互逻辑测行为不测实现**：用 Testing Library 的 `userEvent` 驱动真实用户动作（点击 / 输入 / 拖拽），断言**状态变化 / 回调入参 / DOM 结果**，而不是内部函数被调了几次。
- **把可测逻辑从组件里抽出来**：色彩解析、selector、reducer、命令处理等纯逻辑抽成 `.ts` 纯函数，对它们写表驱动单测——这也是变异测试（见下）能真正咬住的层。

### 变异测试：把"禁止垃圾测试"变成可机检（强制目标）

行覆盖率只问「这行执行了吗」，挡不住没断言的测试。变异测试（Stryker）对源码做语义改动（`>`→`>=`、删语句、`true`→`false`、改 payload），看测试是否因此变红——**存活的变异 = 测试没守住的行为缺口**，正是上面"垃圾测试"的客观度量。

- **本仓库不跑 Stryker，用手工变异检验**：改坏一处实现 → 跑用例 → 记录红了几条 → **逐字节还原**（先备份，`diff` + `shasum` 双重确认还原干净）。
- 判据是「这个变异体杀不杀得死」。**杀不死要如实说**，并且正确的反应是**把断言挪到有区分力的那一层**，不是放宽它——真实例子：删掉深度排序在真存储上杀不死（真树天然父在前），于是补一条纯函数用例把排序钉在它自己该立住的地方。
- 变异分数 < 各包 break 阈值即失败。阈值是按实测基线设的**棘轮地板**，随测试补齐逐步上调——不是设了就不动。
- 看到存活变异不要靠加 `expect(...).toBeDefined()` 凑杀，要补**真正断言被改行为**的用例。

## Bugfix 特殊流程

1. 先理解 bug 的根因
2. 写一个能精确复现 bug 的测试用例
3. 运行测试确认失败（Red）
4. 修复 bug（Green）
5. 确认测试通过，检查是否有相关回归风险

## 回归防护（防止改 A 坏 B）

修改任何功能代码后，必须评估影响范围并运行相关测试：

1. 修改了被多处引用的模块（service、util、hook、type）时，必须运行该模块所有调用方的测试
2. 修改了接口/类型定义时，运行所有依赖该类型的模块测试
3. 修改了共享状态（store、context）时，运行所有消费该状态的组件测试
4. 不确定影响范围时，运行整个包的全量测试：`cd packages/topos-core && npx vitest run`
5. 禁止只跑当前文件的测试就认为改动安全
