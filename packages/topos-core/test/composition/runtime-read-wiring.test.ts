/**
 * **接线证据**：只读那条路真的从组合根接到了 `Read` 上。
 *
 * 本仓有过一次「有实现、有用例、有导出，全仓零调用者」的先例（`orphanJobsOf`）。
 * 边界代码尤其吃这一套：`guardReadablePath` 单测再绿，只要 `createToolSuite` 那行
 * 没接上，用户看到的仍然是"模型读不到自己的运行日志"，而没有任何一处会报错。
 *
 * 反向那条同样是接线证据：清单由 `runtimeReadableRoots(scope)` 派生，因此
 * `<home>/config.json` 里的明文密钥读不到——它不是被一条规则点名挡住的，
 * 是从来没被包含进来。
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
const SECRET = 'sk-绝不该被模型读到-0123456789';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function readToolOf(one: AgentFixture): { tool: Tool; suite: ReturnType<typeof createToolSuite> } {
  const suite = createToolSuite(one.run, BASE);
  const tool = suite.tools.find((candidate) => candidate.name === 'Read');
  if (tool === undefined) {
    throw new Error('工具表里没有 Read');
  }
  return { tool, suite };
}

describe('运行日志的只读通道接到了组合根', () => {
  it('模型读得到本工作区的会话日志', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sessions = fixture.workspace.scope.paths.sessions;
    const log = path.join(sessions, 's-demo', 'events-00000.jsonl');
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.writeFileSync(log, '{"type":"run.started"}\n', 'utf8');
    const { tool, suite } = readToolOf(fixture);

    const result = await tool.execute(
      { path: path.join('s-demo', 'events-00000.jsonl'), scope: 'runtime' },
      suite.context,
    );

    expect(result.ok).toBe(true);
    expect(result.output).toBe('{"type":"run.started"}\n');
  });

  it('同一条路读不到 AGENT_HOME 根下的明文密钥', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const config = path.join(fixture.home, 'config.json');
    fs.writeFileSync(config, JSON.stringify({ models: { secrets: { p1: SECRET } } }), 'utf8');
    const { tool, suite } = readToolOf(fixture);

    const absolute = await tool.execute({ path: config, scope: 'runtime' }, suite.context);
    const climbing = await tool.execute(
      { path: path.join('..', '..', '..', '..', '..', 'config.json'), scope: 'runtime' },
      suite.context,
    );

    expect(absolute.ok).toBe(false);
    expect(absolute.output).not.toContain(SECRET);
    expect(climbing.ok).toBe(false);
    expect(climbing.output).not.toContain(SECRET);
  });

  it('会话日志仍然写不得：可写边界一个字没动', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const sessions = fixture.workspace.scope.paths.sessions;
    const suite = createToolSuite(fixture.run, BASE);
    const write = suite.tools.find((candidate) => candidate.name === 'Write');

    const result = await write?.execute(
      { path: path.join(sessions, 'x.jsonl'), contents: '篡改\n' },
      suite.context,
    );

    expect(result?.ok).toBe(false);
    expect(fs.existsSync(path.join(sessions, 'x.jsonl'))).toBe(false);
  });
});
