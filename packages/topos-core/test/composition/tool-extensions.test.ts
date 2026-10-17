/**
 * 能力块贡献工具的那个口子（`topos-pluggable-core` 第 1 期实测出来的）。
 *
 * 此前只有 `extraTools`，而它是**入参**。第一个真被搬出去的能力块（流程）当场撞上
 * 一件事：它的启动工具要往工作项树上落一棵子树，因此它必须拿到**这次装配真正
 * 在用的那一份** `WorkStore`——而那一份是 `createToolSuite` 在内部造并且包了两层
 * （发增量、派活）才得到的，只出现在返回值上。时序上没有任何调用顺序够得着它。
 *
 * 于是有了 `toolExtensions`：装配之后才求值。
 *
 * **工作项外置之后，"递进去的是哪一个存储"那几条判据搬去了能力 owner**
 * （`test/work-store-identity.test.ts`）：core 已经不认识 `WorkStore` 这个类型，那张表上
 * 也没有 `workStore` 这个字段了——同一性的要求一字未变，只是换成由那个包按运行记忆一份
 * 来兑现。留在这里的是**口子本身**：贡献进不进最终工具表、拿到的上下文是哪几样。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import { createAgent, createToolSuite, type ToolExtensionContext } from '@/composition/index';
import type { Tool, ToolResult } from '@/tools/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
  tools: [],
} as const;

const NOOP: Tool = {
  name: 'ext_noop',
  description: '扩展贡献的工具',
  inputSchema: { properties: {}, type: 'object' },
  execute: async (): Promise<ToolResult> => ({ ok: true, output: '' }),
};

/** 记下贡献被调用时拿到了什么。**只记不判**，判定留给各条用例。 */
function capturing(tools: readonly Tool[] = [NOOP]): {
  readonly seen: ToolExtensionContext[];
  readonly contribute: (context: ToolExtensionContext) => readonly Tool[];
} {
  const seen: ToolExtensionContext[] = [];
  return {
    seen,
    contribute: (context) => {
      seen.push(context);
      return tools;
    },
  };
}

describe('工具贡献的装配', () => {
  it('贡献的工具进最终工具表', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const capture = capturing();

    const suite = createToolSuite(fixture.run, {
      ...BASE,
      toolExtensions: [capture.contribute],
    });

    expect(suite.tools.map((tool) => tool.name)).toContain('ext_noop');
  });

  it('贡献返回空表就是整块不装——降级不是错误', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const suite = createToolSuite(fixture.run, {
      ...BASE,
      toolExtensions: [() => []],
    });

    expect(suite.tools.map((tool) => tool.name)).not.toContain('ext_noop');
  });

  /**
   * **无条件调用贡献**，装不装由贡献方自己按配置判。
   *
   * 反过来（core 替它判、判不出就不调）的话，一个不碰工作项的能力块（提示词工具、
   * 检索工具）会跟着别的块一起消失，而它与那些块毫无关系。判据落在"配置原样递到了"
   * 上——那是贡献方唯一的判据来源。
   */
  it('配置原样递给贡献，装不装由它自己按自己的键判', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const capture = capturing();
    const config = {
      ...BASE,
      extensions: { 'x.y': { on: true } },
      toolExtensions: [capture.contribute],
    };

    createToolSuite(fixture.run, config);

    expect(capture.seen).toHaveLength(1);
    expect(capture.seen[0]?.config.extensions).toEqual({ 'x.y': { on: true } });
  });

  it('宿主工具与能力贡献出现最终重名时拒绝装配，不允许后置工具静默覆盖', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(() =>
      createToolSuite(fixture!.run, {
        ...BASE,
        extraTools: [NOOP],
        toolExtensions: [capturing([{ ...NOOP }]).contribute],
      }),
    ).toThrow(/DUPLICATE_TOOL_NAME.*ext_noop/u);
  });

  it('后一条贡献在装配时看见此前最终工具名，可在返回前隔离冲突组', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    let known: readonly string[] = [];

    const suite = createToolSuite(fixture.run, {
      ...BASE,
      extraTools: [{ ...NOOP, name: 'host_tool' }],
      toolExtensions: [
        () => [NOOP],
        (context) => {
          known = context.knownToolNames();
          return [];
        },
      ],
    });

    expect(known).toEqual(['host_tool', 'ext_noop']);
    expect(suite.tools.map((tool) => tool.name)).toEqual(['host_tool', 'ext_noop']);
  });

  it('配置声明了白名单词表时，后一条贡献看见的名字表含词表，工具表不含', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    let known: readonly string[] = [];

    const suite = createToolSuite(fixture.run, {
      ...BASE,
      expertWhitelistVocabulary: [() => ['ext_noop__alpha', 'ext_noop'], () => ['ext_noop__beta']],
      toolExtensions: [
        () => [NOOP],
        (context) => {
          known = context.knownToolNames();
          return [];
        },
      ],
    });

    expect(known).toEqual(['ext_noop', 'ext_noop__alpha', 'ext_noop__beta']);
    expect(suite.tools.map((tool) => tool.name)).toEqual(['ext_noop']);
  });

  it('贡献拿到本次运行的专家白名单；没有白名单时为 undefined', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scoped = capturing([]);
    const open = capturing([]);

    createAgent(fixture.run, {
      ...BASE,
      expert: { toolNames: ['Read', 'ext_noop__alpha'] },
      toolExtensions: [scoped.contribute],
    });
    createAgent(fixture.run, { ...BASE, toolExtensions: [open.contribute] });

    expect(scoped.seen[0]?.expertToolNames()).toEqual(['Read', 'ext_noop__alpha']);
    expect(open.seen[0]?.expertToolNames()).toBeUndefined();
  });

  it('后置边界工厂拿到该 agent 白名单裁剪后的最终工具对象', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    let seen: readonly Tool[] = [];

    const agent = createAgent(fixture.run, {
      ...BASE,
      tools: [NOOP, { ...NOOP, name: 'hidden' }],
      expert: { toolNames: ['ext_noop'] },
      boundaryForTools: (tools) => {
        seen = tools;
        return () => undefined;
      },
    });

    expect(seen).toEqual(agent.tools);
    expect(seen.map((tool) => tool.name)).toEqual(['ext_noop']);
  });

  it('扩展可把本轮实际存在的工具追加到专家白名单，缺席项不会凭空出现', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const agent = createAgent(fixture.run, {
      ...BASE,
      tools: [NOOP, { ...NOOP, name: 'hidden' }],
      expert: { toolNames: ['hidden'] },
      optionalExpertToolNames: ['ext_noop', 'not-installed'],
    });

    expect(agent.tools.map((tool) => tool.name)).toEqual(['hidden', 'ext_noop']);
  });

  it('最终化器在 agentExtensions 追加工具后运行并决定模型实际拿到的工具对象', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const late = { ...NOOP, description: '派生运行扩展后置贡献的同名宿主工具' };
    let seen: readonly Tool[] = [];

    const agent = createAgent(fixture.run, {
      ...BASE,
      toolExtensions: [() => [NOOP]],
      agentExtensions: [() => ({ tools: [late] })],
      toolFinalizers: [
        (tools) => {
          seen = tools;
          return tools.filter((tool) => tool === late);
        },
      ],
    });

    expect(seen).toEqual([NOOP, late]);
    expect(agent.tools).toEqual([late]);
  });
});

/**
 * **字段表的跳闸：多一个没报备的字段就红。**
 *
 * 流程那一组切这个口子时留了一句「这个清单定不下来，每一组都会各加一个字段」。
 * 它定得下来，判据写在 `ToolExtensionContext` 的注释里——**重新造一份就会错的
 * 东西才进来**。产物那一组要的 `ArtifactLibrary` 是个无状态装饰器（造两份行为
 * 逐字相同），「新建专家」工具要的 `knownToolNames` 是时序问题且今天零消费者，
 * 工作项、子代理、团队要的三样根本活在另一个接缝上。
 *
 * 这条用例本身不判对错，它只保证**下一个想加字段的人必须先来那张表里写理由**。
 * 与 `test/loop/scope.test.ts` 的逐项白名单同一手法、同一条理由：放松一次没人会
 * 发现，而白名单一旦写死，多一行就得有人签字。
 */
describe('跳闸：工具贡献上下文的字段表', () => {
  const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

  /** 报备过的字段，逐项对应 `ToolExtensionContext` 注释里那张判据表。 */
  const DECLARED_FIELDS = ['run', 'config', 'knownToolNames', 'expertToolNames'];

  it('`ToolExtensionContext` 的成员恰好是报备过的那几个', async () => {
    const source = await readFile(path.join(srcRoot, 'composition', 'tools.ts'), 'utf8');
    const body = /export interface ToolExtensionContext \{([\s\S]*?)\n\}/.exec(source)?.[1] ?? '';
    /*
     * **字段与方法都要认**：`knownToolNames` 是一个 thunk（这张表装完才知道答案），
     * 只认 `readonly x:` 的正则会对它视而不见——而"多一个没报备的成员就红"那条纪律
     * 不该因为下一个人把它写成方法就失效。
     */
    const members = [...body.matchAll(/^\s{2}(?:readonly )?([A-Za-z_$][\w$]*)\??[:(]/gm)].map(
      (matched) => matched[1] as string,
    );

    // 扫描确实认出了东西：塌成空表会让下面那条断言变成空头支票。
    expect(members.length).toBeGreaterThanOrEqual(3);
    expect(members.sort()).toEqual([...DECLARED_FIELDS].sort());
  });

  /**
   * **`run` 递的是同一个对象，不是一份浅拷贝。**
   *
   * 这条看着像废话，但它正是判据表里 `run` 那一行的内容：作用域句柄的同一性是有
   * 语义的——`run.signal`、`run.dispose`、以及按 `run.session` 做 `WeakMap` 缓存的
   * 那几处（插件里按运行缓存仓储的写法就是），换一个包装对象
   * 就全部失灵，而且一处都不会报错。
   */
  it('递的 run 与调用方手里那个是同一个对象', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const capture = capturing();

    createToolSuite(fixture.run, { ...BASE, toolExtensions: [capture.contribute] });

    expect(capture.seen[0]?.run).toBe(fixture.run);
  });
});
