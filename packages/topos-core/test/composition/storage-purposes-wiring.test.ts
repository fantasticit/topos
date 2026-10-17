/**
 * **接线证据**：组合根配置里的 `runtimeStoragePurposes` 真的出现在模型读到的拒绝回执里。
 * 纯函数单测再绿，`createToolSuite` 少转一行，用户看到的仍是中性文案。
 */
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition/index';
import type { Tool } from '@/tools';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

async function receiptFor(purposes: readonly string[] | undefined): Promise<string> {
  fixture = await makeAgentFixture({ attempts: [] });
  const suite = createToolSuite(fixture.run, {
    requiredEnforcement: 'full',
    deploymentMode: 'danger-full-access',
    ...(purposes === undefined ? {} : { runtimeStoragePurposes: purposes }),
  });
  const write = suite.tools.find((tool: Tool) => tool.name === 'Write');
  if (write === undefined) {
    throw new Error('工具表里没有 Write');
  }
  const target = path.join(fixture.workspace.scope.paths.sessions, 'forged.jsonl');
  const result = await write.execute({ path: target, contents: 'x' }, suite.context);
  expect(result.ok).toBe(false);
  return result.output;
}

describe('受保护目录回执随组合根声明变化', () => {
  it('声明的用途进入真实 Write 的拒绝回执', async () => {
    const receipt = await receiptFor(['甲资料', '乙配置']);
    expect(receipt).toContain('甲资料');
    expect(receipt).toContain('乙配置');
  });

  it('没有声明时回执不含任何用途，仍说明有插件数据', async () => {
    const receipt = await receiptFor(undefined);
    expect(receipt).not.toContain('甲资料');
    expect(receipt).toContain('插件数据');
  });
});
