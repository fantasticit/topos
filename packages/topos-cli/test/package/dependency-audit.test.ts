/**
 * 依赖审计（tasks 1.2）。
 *
 * 一条界线：**允许终端渲染库，禁止应用框架与 agent 编排框架。**
 *
 * 两者的差别不在体量，而在**谁做决定**。渲染库回答"这一行画成什么样"，
 * 决定权仍在我们手里；编排框架回答"agent 下一步该干什么"，那正是 Topos
 * 存在的理由所在。一旦编排框架进了 dependencies，循环、工具调度、审批、
 * 上下文策略会立刻长在它的抽象上，后续再拆的代价是重写。
 *
 * 白名单是**逐个点名**的，而不是"别太多就行"：后者是软规矩，第二个依赖会以
 * 「反正还没超」的姿态混进来。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  name: string;
  version: string;
  type: string;
  bin?: Record<string, string>;
  engines?: Record<string, string>;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

/**
 * **装好的那一份 ink** 自己声明的清单（不是我们抄在文档里的版本号）。
 *
 * 本包对外承诺的 Node 下限，实际上完全由 ink 决定——它带着 yoga 的原生绑定与
 * 一个自己的 react-reconciler，跑不起来的时候是加载即崩，不是功能降级。
 * 把契约钉在这个文件上，是为了让「升了 ink 却忘了改 engines」这件事在 CI 里红，
 * 而不是在用户的旧 Node 上红。
 */
const inkManifest = JSON.parse(
  readFileSync(path.join(packageRoot, 'node_modules/ink/package.json'), 'utf8'),
) as { version: string; engines?: Record<string, string> };

/** agent / graph / chain 编排框架。前缀匹配，覆盖同族的 scope 包。 */
const ORCHESTRATION_BLACKLIST = [
  'langchain',
  '@langchain/',
  'langgraph',
  '@langgraph/',
  'deepagents',
  'pi-coding-agent',
  '@mariozechner/pi-',
  '@anthropic-ai/claude-agent-sdk',
  '@anthropic-ai/claude-code',
  'ai',
  '@ai-sdk/',
  'llamaindex',
  'crewai',
  'autogen',
  'mastra',
  '@mastra/',
];

/**
 * 应用框架（design：「必须是渲染库而非应用框架」）。
 *
 * 命令行参数解析、依赖注入容器、插件生命周期——这些一旦引入，命令面的形状
 * 就由框架决定，而命令面正是协议消费方式的体现。`oclif` / `nest` 这类框架
 * 还会带来自己的模块系统与装饰器，把包锁死在它的版本节奏上。
 */
const APP_FRAMEWORK_BLACKLIST = [
  'oclif',
  '@oclif/',
  '@nestjs/',
  'commander',
  'yargs',
  'meow',
  'cac',
  'clipanion',
  'inversify',
  'tsyringe',
  'express',
  'fastify',
];

/**
 * 运行时依赖的白名单，逐个点名。
 *
 * - `@topos/core`：协议与运行时本体。命令行的全部存在意义就是消费它。
 * - `@topos/doctor`：环境自检。`topos doctor` 从此是它的**消费者**——探测只此一份，
 *   两处各写一遍正是「自检说 partial 而归档说 full」的来路。
 * - `ink`：**渲染库**（design D2.5）。它提供的是 flexbox 布局与声明式重绘，
 *   不规定应用怎么组织、不接管命令分发，换掉它只需重写 `src/render/`。
 * - `react`：ink 的宿主运行时。它随 ink 一同进来，不是独立的技术选择。
 * - `@topos/plugin-workflow` / `@topos/plugin-memory` / `@topos/plugin-context`：
 *   三块能力。它们此前住在 core 里，搬出去之后**装配它们是宿主的事**——命令行是
 *   组合根之一，这三条依赖就是"这个部署装了流程、记忆、上下文管理"这句话的落点。
 *   将来的能力块插件按同一条进这张白名单：**逐个点名**，不许开 `@topos/plugin-*` 通配，
 *   否则"这个部署装了什么"就从一份可读的清单退化成一次 glob 匹配。
 */
const RUNTIME_ALLOWLIST = [
  '@topos/core',
  '@topos/builtin-plugins',
  '@topos/doctor',
  // 随仓预制的专家与专家团：资产 + 一个读取函数，**是依赖不是插件**（它一行运行时
  // 代码都不注册）。漏声明的现象是「专家清单里少了 27 个人」，而没有一处会报错。
  '@topos/experts',
  // 用户级 MCP 服务器。命令行是两个组合根之一，`commands/mcp.ts` 与
  // `commands/runtime-run-body.ts` 都直接引它——"这个部署装了 MCP"这句话的落点。
  'ink',
  'react',
];

const runtimeDeps = [
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.peerDependencies ?? {}),
];

const isBanned =
  (list: readonly string[]) =>
  (name: string): boolean =>
    list.some((banned) => (banned.endsWith('/') ? name.startsWith(banned) : name === banned));

describe('依赖审计', () => {
  it('整棵 CLI 源码只消费通用插件目录，不直接引用任何具体插件', () => {
    const sourceRoot = path.join(packageRoot, 'src');
    const files = readdirSync(sourceRoot, { recursive: true, withFileTypes: true }).filter(
      (entry) => entry.isFile() && /\.tsx?$/.test(entry.name),
    );
    expect(files.length).toBeGreaterThan(50);
    const offenders = files.filter((entry) =>
      /(?:from\s*|import\s*\(\s*)['"]@topos\/plugin-/.test(
        readFileSync(path.join(entry.parentPath, entry.name), 'utf8'),
      ),
    );
    expect(offenders.map((entry) => entry.name)).toEqual([]);
    expect(runtimeDeps.filter((name) => name.startsWith('@topos/plugin-'))).toEqual([]);
  });
  it('运行时依赖不含任何 agent 编排框架', () => {
    expect(runtimeDeps.filter(isBanned(ORCHESTRATION_BLACKLIST))).toEqual([]);
  });

  it('运行时依赖不含任何应用框架——渲染库可以，框架不行', () => {
    expect(runtimeDeps.filter(isBanned(APP_FRAMEWORK_BLACKLIST))).toEqual([]);
  });

  it('运行时依赖是逐个点名的白名单，整体相等而不是"数量别太多"', () => {
    expect([...runtimeDeps].sort()).toEqual([...RUNTIME_ALLOWLIST].sort());
  });

  it('白名单里的每一个也必须扛得住两张黑名单——放行不等于免检', () => {
    const banned = isBanned([...ORCHESTRATION_BLACKLIST, ...APP_FRAMEWORK_BLACKLIST]);
    expect(RUNTIME_ALLOWLIST.filter(banned)).toEqual([]);
  });

  it('黑名单匹配规则本身有效：精确名与 scope 前缀都能命中，且不误伤', () => {
    const banned = isBanned([...ORCHESTRATION_BLACKLIST, ...APP_FRAMEWORK_BLACKLIST]);
    expect([
      banned('ai'),
      banned('@langchain/core'),
      banned('yargs'),
      banned('@oclif/core'),
    ]).toEqual([true, true, true, true]);
    // 名字里含 ai / ink 的正常包必须放行。
    expect([banned('aim'), banned('ink-testing-library'), banned('ink')]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('编排框架在 devDependencies 里同样不允许——测试也不该长在框架上', () => {
    const devDeps = Object.keys(manifest.devDependencies ?? {});
    expect(devDeps.filter(isBanned(ORCHESTRATION_BLACKLIST))).toEqual([]);
  });
});

describe('包清单', () => {
  it('是 ESM 包，且提供名为 topos 的可执行入口', () => {
    expect([manifest.name, manifest.type, manifest.bin?.topos]).toEqual([
      '@topos/cli',
      'module',
      './bin/topos.mjs',
    ]);
  });

  it('声明 Node ≥22，且与 ink 自己声明的下限逐字相等', () => {
    // `>=22` 而不是锁死 22.x：24 同样在支持范围内。
    expect(manifest.engines?.node).toBe('>=22');
    // ink 7 是 `>=22`。升了 ink 却漏改 engines，对外承诺就成了谎话——
    // 而它会在用户的旧 Node 上崩，不会在 CI 里崩。这一条把它拉回 CI。
    expect(manifest.engines?.node).toBe(inkManifest.engines?.node);
  });

  it('工作区内引用 @topos/core（tasks 1.3）', () => {
    expect(manifest.dependencies?.['@topos/core']).toBe('workspace:*');
  });

  it('源码里的版本常量与清单一致', async () => {
    const { CLI_VERSION } = (await import('@/version.js')) as { CLI_VERSION: string };
    expect(CLI_VERSION).toBe(manifest.version);
  });
});
