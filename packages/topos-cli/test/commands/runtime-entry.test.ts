/**
 * `commands/runtime.ts` **作为入口**的那一半：装配按关注点拆进了 `runtime-*.ts`，
 * 而这个名字必须继续是包内十几处 `import { … } from './runtime.js'` 的那一个。
 *
 * 判据是**转出面的集合相等**，不是"某个名字还在"：
 *
 *  - 少一个名字 → 某条命令编译不过，那还算响；
 *  - **多一个名字才是真正的坏路**——拆分时顺手把 `capabilitiesOf` / `pluginWiringOf`
 *    这类文件私有的东西一并转出去，编译一路绿，而"本包内部的装配细节"就此变成了
 *    对外承诺。集合相等两个方向一起守，是这条用例存在的唯一理由。
 *
 * 类型转出不在运行时的对象上，由下面那次 `import type` + 用到它们的类型标注交给
 * `tsc --noEmit` 守：删掉其中任何一个，typecheck 当场红。
 */
import { describe, expect, it } from 'vitest';

import * as runtime from '@/commands/runtime';
import type {
  AgentRunOptions,
  ProcessOptions,
  RunPhase,
  TurnRunOptions,
  WorkspaceOptions,
  CliKernelPluginContributions,
  KernelPluginBootDeps,
} from '@/commands/runtime';

/** 拆分之前 `runtime.ts` 转出的**值**，一个不多一个不少。 */
const EXPECTED_VALUE_EXPORTS = [
  'COMMAND_STILL_AVAILABLE',
  'DEFAULT_TURN_BUDGET',
  'bootCliKernelPlugins',
  'commandRemedyOf',
  'createAgentRunBody',
  'createTurnRunBody',
  'endpointTransport',
  'openProcess',
  'openSession',
  'openWorkspace',
  'respondersOf',
];

/**
 * 类型那一半的验收点：这个别名只要引得到全部七个名字就成立，
 * 引不到时 `tsc --noEmit` 报错，而不是靠某条断言。
 */
type ExportedTypes = readonly [
  ProcessOptions,
  WorkspaceOptions,
  KernelPluginBootDeps,
  CliKernelPluginContributions,
  RunPhase,
  TurnRunOptions,
  AgentRunOptions,
];

describe('runtime.ts 仍是装配点的那一个入口', () => {
  it('转出的值与拆分之前逐字相同——多转出一个内部细节同样红', () => {
    expect(Object.keys(runtime).sort()).toEqual([...EXPECTED_VALUE_EXPORTS].sort());
  });

  it('每个名字都真的指到实现，不是一个空壳', () => {
    const kinds = Object.fromEntries(
      Object.entries(runtime).map(([name, value]) => [name, typeof value]),
    );

    expect(kinds).toEqual({
      COMMAND_STILL_AVAILABLE: 'string',
      DEFAULT_TURN_BUDGET: 'number',
      bootCliKernelPlugins: 'function',
      commandRemedyOf: 'function',
      createAgentRunBody: 'function',
      createTurnRunBody: 'function',
      endpointTransport: 'function',
      openProcess: 'function',
      openSession: 'function',
      openWorkspace: 'function',
      respondersOf: 'function',
    });
  });

  it('七个类型也都还在入口上——引不到时 typecheck 就红了', () => {
    const arity: ExportedTypes['length'] = 7;

    expect(arity).toBe(7);
  });
});
