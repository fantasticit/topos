/**
 * `@topos/core/testing`：**仓内测试专用**的夹具与测试替身。
 *
 * 三条边界，缺一不可：
 *
 *  1. **内部契约，不对第三方承诺稳定。** 它不属于协议，不进 v1 冻结，也不走「次版本照收」；
 *     增删导出要改 `test/package/testing-surface.test.ts` 的名字快照，破坏性改动在同一个 PR 里
 *     迁完所有消费者，不留兼容层。
 *  2. **产线不得引用。** 任何 `src/` 下的文件（含 core 自己除本目录外的所有模块、各插件、
 *     host / cli / app）都不许 import 它；三道门禁守着：core 结构门禁、`plugin-acceptance`
 *     的跨包扫描、ESLint `no-restricted-imports`。
 *  3. **不得 import 测试框架**（`vitest` / `node:test`）。夹具返回数据，断言由用例自己做，
 *     否则 `@topos/core` 会凭空多一条对测试框架的运行时依赖。
 *
 * 本目录只用**相对 import**，不用 `@/`：各插件的 vitest / tsc 把 `@topos/core/*` 别名到 core 的
 * `src`，一旦出现 `@/` 就会撞上「一个别名不可能同时指两个包」。
 *
 * 末尾那 7 个真实本地接缝工厂是对公开入口口径（「接缝的具体化只发生在组合根」）的受控例外：
 * 在测试里，用例就是临时组合根。例外只开在这一个子路径上。
 */

// 脚本化模型替身
export {
  collectEvents,
  collectTelemetry,
  createFakeTransport,
  messagesOf,
  recordingSleep,
  usage,
} from './model.js';
export type {
  EventCollector,
  FakeTransport,
  FakeTransportOptions,
  ScriptedAttempt,
  TelemetryCollector,
} from './model.js';

// 会话日志构造器
export {
  assistantMessage,
  at,
  log,
  runModel,
  runSettled,
  runUsage,
  toolCall,
  toolResult,
  turnEnded,
  turnStarted,
  userMessage,
} from './log-fixture.js';

// 内存 / 桩存储与临时 home
export { dropHome, makeHome, memoryDocStore, stubBlobStore, stubEventStore } from './seams.js';

// 接缝替身与从组合根装起的 agent 夹具
export { fakeRunner, fakeSandbox, makeAgentFixture } from './agent-fixture.js';
export type { AgentFixture, AgentFixtureOptions, FakeRunner } from './agent-fixture.js';

// 工具替身、循环夹具、工具执行上下文夹具
export {
  completion,
  failingTool,
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  truncatedStep,
  userInput,
} from './loop-fixture.js';
export type {
  FakeTool,
  FakeToolOptions,
  FixtureOptions,
  LoopFixture,
  ScriptedCall,
} from './loop-fixture.js';
export { makeToolContext } from './tools.js';
export type { ToolContextFixture } from './tools.js';

// 事件契约校验器
export { validReplayEntryContent } from '../observability/replay-entry-validation.js';
export { sealedFactProblemOf } from '../session/sealed-facts.js';

// 真实本地接缝工厂（仅限测试入口再导出）
export {
  createLocalBlobStore,
  createLocalDocStore,
  createLocalEventStore,
} from '../store/index.js';
export { createNodePathResolver } from '../node/path-resolver.js';
export { createNodeProcessRunner } from '../node/process-runner.js';
export { createNodePromptFileSystem } from '../node/prompt-fs.js';
export { createNodeWorkspaceFs } from '../node/workspace-fs.js';
