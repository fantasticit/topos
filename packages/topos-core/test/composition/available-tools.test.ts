import { afterEach, expect, it } from 'vitest';
import { createAgent } from '@/composition/index';
import type { AgentFixture } from '@/testing/index';
import { makeAgentFixture, userInput } from '@/testing/index';
import type { Tool } from '@/tools/types';

let fixture: AgentFixture | undefined;
afterEach(async () => fixture?.cleanup());
const tool = (name: string): Tool => ({
  name,
  description: name,
  inputSchema: { type: 'object', properties: {} },
  execute: async () => ({ ok: true, output: '' }),
});
it('运行子集在所有贡献及可选工具补全后严格裁剪，并贯通模型请求', async () => {
  fixture = await makeAgentFixture({
    attempts: [
      {
        chunks: [
          { type: 'message_start', messageId: 'a' },
          { type: 'text_delta', text: '已收到' },
          { type: 'stop', reason: 'end_turn' },
        ],
      },
    ],
  });
  const agent = createAgent(fixture.run, {
    modelName: 'm',
    systemPrompt: false,
    requiredEnforcement: 'full',
    deploymentMode: 'workspace-write',
    tools: [tool('Read'), tool('Bash')],
    expert: { toolNames: ['Read'] },
    optionalExpertToolNames: ['Bash', 'late'],
    toolExtensions: [() => [tool('late')]],
    availableToolNames: ['Read'],
  });
  expect(agent.tools.map((one) => one.name)).toEqual(['Read']);
  await agent.start({ input: userInput('核对') });
  expect(fixture.transport.requests[0]!.tools?.map((one) => one.name)).toEqual(['Read']);
});
it.each([undefined, []])('缺省与显式空子集不同：%s', async (availableToolNames) => {
  fixture = await makeAgentFixture({ attempts: [] });
  const agent = createAgent(fixture.run, {
    modelName: 'm',
    requiredEnforcement: 'full',
    deploymentMode: 'workspace-write',
    tools: [tool('Read')],
    availableToolNames,
  });
  expect(agent.tools.map((one) => one.name)).toEqual(availableToolNames ? [] : ['Read']);
});
