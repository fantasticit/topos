import { expect, it } from 'vitest';
import { createAskUserTool } from '@/security/ask';
import type { InputRequest } from '@/protocol/requests';
import type { ToolContext } from '@/tools/types';

it('多选模式送达应答通道，多个 choiceIds 完整返回模型', async () => {
  let received: InputRequest | undefined;
  const tool = createAskUserTool({
    timeoutMs: 0,
    ask: async (request) => {
      received = request;
      return { outcome: 'answered', choiceIds: ['a', 'b'] };
    },
  });
  const result = await tool.execute(
    {
      prompt: ['选择材料'],
      multiple: true,
      choices: [
        { id: 'a', label: '文档' },
        { id: 'b', label: '表格' },
      ],
    },
    {} as ToolContext,
  );
  expect(received?.multiple).toBe(true);
  expect(result.ok).toBe(true);
  expect(result.output).toContain('a');
  expect(result.output).toContain('b');
});
