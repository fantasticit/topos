/**
 * `@topos/cli` —— Topos 命令行。
 *
 * > **本包领域无关。** 它当前寄居在一个产品仓库里开发，但不含、也不得含任何
 * > 宿主业务的概念。将来随 `@topos/core` 一同独立发布。机检见
 * > `test/package/layer-boundaries.test.ts`。
 *
 * 命令行存在的首要价值不是好用，而是**在协议冻结前把设计缺陷暴露出来**：
 * 它是协议最简单的一个消费者，两天能接完；等 Web 全接完才发现帧设计有问题，
 * 代价是两端返工。协议 v1 冻结的前置条件，就是它被命令行真实消费过一次。
 *
 * 三层各自封闭，边界由 ESLint 强制：
 *
 * | 目录             | 认识什么                       | 不认识什么          |
 * | ---------------- | ------------------------------ | ------------------- |
 * | `src/transport/` | 帧、编解码、管道               | 渲染库、agent 语义  |
 * | `src/view/`      | 帧 + 呈现词汇（唯一的翻译层）  | 渲染库              |
 * | `src/render/`    | 呈现词汇、ink                  | 协议、运行时        |
 * | `src/report/`    | 会话事实、文件系统、脱敏登记表 | 渲染库、帧          |
 * | `src/commands/`  | 以上全部 + 运行时 + 文件系统   | —                   |
 *
 * 命令层是唯一"什么都认识"的一层，也因此是唯一装配 `@topos/core` 运行时入口的地方。
 */
export { EXIT_CODES, isSuccessExit } from './exit-codes.js';
export type { ExitCode } from './exit-codes.js';
export { CLI_VERSION, runtimeFacts } from './version.js';
export type { RuntimeFacts } from './version.js';
export { runCli } from './cli.js';
export type { CliDeps, CliIo } from './cli.js';

export * from './transport/index.js';
export * from './view/index.js';
export * from './render/index.js';
export * from './commands/index.js';
