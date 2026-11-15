/**
 * **接线证据**：`.topos` 的可写口子真的从组合根接到了 `Write` / `Edit` 上。
 *
 * 本仓有过一次「有实现、有用例、有导出，全仓零调用者」的先例（`orphanJobsOf`）。
 * 边界代码尤其吃这一套：`guardRuntimeWritePath` 单测再绿，只要 `createToolSuite`
 * 那两行没接上，用户看到的仍然是"模型写不进新条目"，而没有任何一处会报错。
 *
 * 反向的三条同样是接线证据：可写根经 `assertRuntimeWriteAccess` 校验，因此
 * 会话日志、捆绑的 Node 与明文密钥写不进去——它们不是被一条规则点名挡住的，
 * 是从来没被包含进来；而"把整个数据根开放出去"这种配置在装配时当场炸。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition/index';
import type { Tool } from '@/tools';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

const BASE = {
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
  bashTool: process.platform !== 'win32',
} as const;
const SECRET = 'sk-绝不该被模型改到-0123456789';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function scratchOf(one: AgentFixture): string {
  const scratch = path.join(one.home, 'desktop', 'scratch-a');
  fs.mkdirSync(scratch, { recursive: true });
  return scratch;
}

function toolOf(one: AgentFixture, name: string, roots: readonly string[]) {
  const suite = createToolSuite(one.run, { ...BASE, runtimeWritableRoots: roots });
  const tool = suite.tools.find((candidate: Tool) => candidate.name === name);
  if (tool === undefined) {
    throw new Error(`工具表里没有 ${name}`);
  }
  return { tool, suite };
}

describe('`.topos` 的可写口子接到了组合根', () => {
  it('模型写得进开放出来的开放目录', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    const { tool, suite } = toolOf(fixture, 'Write', [scratch]);

    const result = await tool.execute(
      { path: 'dusk/item.json', scope: 'runtime', contents: '{"id":"dusk"}\n' },
      suite.context,
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(path.join(scratch, 'dusk', 'item.json'), 'utf8')).toBe(
      '{"id":"dusk"}\n',
    );
  });

  it('读得到刚写下的条目——可写根同时是可读根，否则下次覆盖前读不了它', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    fs.writeFileSync(path.join(scratch, 'dawn.json'), '{"id":"dawn"}\n', 'utf8');
    const { tool, suite } = toolOf(fixture, 'Read', [scratch]);

    const result = await tool.execute({ path: 'dawn.json', scope: 'runtime' }, suite.context);

    expect(result.ok).toBe(true);
    expect(result.output).toBe('{"id":"dawn"}\n');
  });

  it('读了再改一份既有条目，整条路走得通', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    const file = path.join(scratch, 'dawn.json');
    fs.writeFileSync(file, '{"id":"dawn"}\n', 'utf8');
    // 同一份 suite：登记册（先读后写）挂在它的 context 上，两份 suite 各有各的册子。
    const suite = createToolSuite(fixture.run, { ...BASE, runtimeWritableRoots: [scratch] });
    const read = suite.tools.find((candidate: Tool) => candidate.name === 'Read');
    const edit = suite.tools.find((candidate: Tool) => candidate.name === 'Edit');

    await read?.execute({ path: file, scope: 'runtime' }, suite.context);
    const result = await edit?.execute(
      { path: file, scope: 'runtime', oldText: '"dawn"', newText: '"dawn-2"' },
      suite.context,
    );

    expect(result?.ok).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('{"id":"dawn-2"}\n');
  });
});

describe('同一条路上运行时必需的东西仍然改不得', () => {
  it('会话日志写不进去：可写清单里从来没有它', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    const log = path.join(fixture.workspace.scope.paths.sessions, 'x.jsonl');
    const { tool, suite } = toolOf(fixture, 'Write', [scratch]);

    const result = await tool.execute(
      { path: log, scope: 'runtime', contents: '篡改\n' },
      suite.context,
    );

    expect(result.ok).toBe(false);
    expect(fs.existsSync(log)).toBe(false);
  });

  it('明文密钥所在的系统配置改不动', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    const config = path.join(fixture.home, 'config.json');
    fs.writeFileSync(config, JSON.stringify({ models: { secrets: { p1: SECRET } } }), 'utf8');
    const { tool, suite } = toolOf(fixture, 'Write', [scratch]);

    const result = await tool.execute(
      { path: config, scope: 'runtime', contents: '{}' },
      suite.context,
    );

    expect(result.ok).toBe(false);
    expect(fs.readFileSync(config, 'utf8')).toContain(SECRET);
  });

  it('捆绑的 Node 入口改不动，且拒绝理由说得出它是运行时必需的', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    const bin = path.join(fixture.home, 'bin', 'node');
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, '#!伪装的 Node\n', 'utf8');
    const { tool, suite } = toolOf(fixture, 'Write', [scratch]);

    const result = await tool.execute({ path: bin, scope: 'runtime', contents: '' }, suite.context);

    expect(result.ok).toBe(false);
    expect(result.output ?? '').toContain('运行时必需');
    expect(fs.readFileSync(bin, 'utf8')).toBe('#!伪装的 Node\n');
  });

  it('宿主把整个数据根当可写根时，装配当场炸——不留到运行期', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const one = fixture;

    expect(() => createToolSuite(one.run, { ...BASE, runtimeWritableRoots: [one.home] })).toThrow();
  });
});

/**
 * **新加一处消费者不会绕过这份判定。**
 *
 * 这一条不点名任何工具：它从工具表的 `inputSchema` 里**发现**所有认得
 * `scope: 'runtime'` 的工具，逐个喂一条运行时必需的路径。某天有人加了第四个带这个
 * scope 的工具、却自己写了一套路径判定，这里当场红——而不是等到它把捆绑的 Node
 * 覆盖掉之后才有人发现。
 */
describe('凡是认得 runtime 这个 scope 的工具，都过同一份判定', () => {
  function runtimeScopedTools(tools: readonly Tool[]): readonly Tool[] {
    return tools.filter((tool) => {
      const scope = tool.inputSchema.properties.scope as { enum?: readonly string[] } | undefined;
      return (scope?.enum ?? []).includes('runtime');
    });
  }

  it('每一个都拒绝捆绑的 Node 入口', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    const bin = path.join(fixture.home, 'bin', 'node');
    fs.mkdirSync(path.dirname(bin), { recursive: true });
    fs.writeFileSync(bin, '#!伪装的 Node\n', 'utf8');
    const suite = createToolSuite(fixture.run, { ...BASE, runtimeWritableRoots: [scratch] });
    const scoped = runtimeScopedTools(suite.tools);

    const outcomes = await Promise.all(
      scoped.map(async (tool) => {
        const result = await tool.execute(
          { path: bin, scope: 'runtime', contents: '', oldText: '#!伪装的 Node', newText: 'x' },
          suite.context,
        );
        return { name: tool.name, ok: result.ok };
      }),
    );

    // 至少三个（Read / Write / Edit）——发现不到工具时这条会空过，那才是最坏的绿。
    expect(outcomes.length).toBeGreaterThanOrEqual(3);
    expect(outcomes.filter((entry) => entry.ok)).toEqual([]);
    expect(fs.readFileSync(bin, 'utf8')).toBe('#!伪装的 Node\n');
  });
});

describe('缺省一字不变', () => {
  it('不配可写根时那条路一律拒绝，工作区边界一个字没动', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);
    const suite = createToolSuite(fixture.run, BASE);
    const write = suite.tools.find((candidate: Tool) => candidate.name === 'Write');

    const runtime = await write?.execute(
      { path: path.join(scratch, 'x.json'), scope: 'runtime', contents: '{}' },
      suite.context,
    );
    const inside = await write?.execute(
      { path: 'a.txt', contents: '工作区里照常写\n' },
      suite.context,
    );

    expect(runtime?.ok).toBe(false);
    expect(inside?.ok).toBe(true);
    expect(fs.existsSync(path.join(scratch, 'x.json'))).toBe(false);
  });

  it('开放目录不进沙箱的可写根——`Bash` 里的 rm 够不着它', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const scratch = scratchOf(fixture);

    const suite = createToolSuite(fixture.run, { ...BASE, runtimeWritableRoots: [scratch] });

    expect(suite.context.policy.extraWritableRoots ?? []).not.toContain(scratch);
  });

  /*
   * **「派生运行不继承运行时可写根」那一条搬走了。**
   *
   * 它断的是 `childAgentConfig` 的产出，而那个函数随派生运行外置到了
   * 它自己的能力包（成员那半边一直在团队那侧的 `member.test.ts` 里）。
   * core 这一侧留下的是**可写口子本身**：它真的从组合根接到了 `Write` / `Edit` 上，
   * 以及三条反向的接线证据（会话日志、捆绑的 Node、明文密钥都写不进去）。
   */
});
