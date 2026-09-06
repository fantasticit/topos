import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComposerAnswer } from '@/features/conversation/ui/requests/ComposerAnswer.js';
import { McpSetupRequests } from '@/app/composition/McpSetupRequests.js';
import type { McpPort } from '@/features/mcp/model/index.js';
import type { PendingRequest } from '@/platform/host/contracts/pending-request.js';

afterEach(cleanup);
const pending: PendingRequest = {
  id: 'setup',
  request: {
    type: 'input',
    prompt: '连接服务',
    configuration: {
      kind: 'mcp',
      service: { serverId: 'research', name: '资料检索', toolPatterns: ['mcp__research__search*'] },
    },
    choices: [
      { id: 'ready', label: '继续' },
      { id: 'skip', label: '跳过' },
    ],
  },
};
function portOf(tool = 'mcp__research__search') {
  return {
    load: vi.fn().mockResolvedValue({ version: 1, servers: [] }),
    upsert: vi.fn().mockResolvedValue({ version: 1, servers: [] }),
    activate: vi.fn().mockResolvedValue({
      test: { ok: true, tools: [{ name: tool }], diagnostics: [] },
      config: { version: 1, servers: [] },
    }),
  } as unknown as McpPort;
}
function setup(port: McpPort) {
  const answer = vi.fn();
  const view = render(
    <McpSetupRequests port={port}>
      <ComposerAnswer pending={pending} onAnswer={answer} />
    </McpSetupRequests>,
  );
  return { ...view, answer };
}
async function configure(container: HTMLElement) {
  await waitFor(() =>
    expect(
      (container.querySelector('[data-mcp-setup-configure]') as HTMLButtonElement)?.disabled,
    ).toBe(false),
  );
  fireEvent.click(container.querySelector('[data-mcp-setup-configure]')!);
  fireEvent.change(within(container).getByLabelText('命令'), { target: { value: 'local-mcp' } });
  fireEvent.click(container.querySelector('[data-mcp-editor-save]')!);
}
describe('任务内 MCP 配置卡', () => {
  it('保存和激活通过后自动应答，凭据与地址不进入应答', async () => {
    const port = portOf();
    const { container, answer } = setup(port);
    await configure(container);
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
    expect(port.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'research', command: 'local-mcp' }),
    );
    expect(port.activate).toHaveBeenCalledWith('research');
    expect(answer.mock.calls[0]?.[0]).toMatchObject({ type: 'input', choiceId: 'ready' });
    expect(JSON.stringify(answer.mock.calls)).not.toContain('local-mcp');
  });
  it('已连接却缺少要求工具时不恢复，可跳过保留原任务', async () => {
    const { container, answer } = setup(portOf('mcp__research__other'));
    await configure(container);
    await waitFor(() => expect(container.querySelector('[data-mcp-setup-error]')).not.toBeNull());
    expect(document.activeElement).toBe(container.querySelector('[data-mcp-setup-error]'));
    expect(answer).not.toHaveBeenCalled();
    fireEvent.click(container.querySelector('[data-mcp-setup-skip]')!);
    expect(answer.mock.calls[0]?.[0]).toMatchObject({ choiceId: 'skip' });
  });
  it('已有配置可以直接重新连接，不要求重填或覆盖凭据', async () => {
    const port = portOf();
    vi.mocked(port.load).mockResolvedValue({
      version: 1,
      servers: [
        {
          id: 'research',
          name: '资料检索',
          transport: 'streamable-http',
          url: { configured: true },
          bearer: { configured: true, source: 'stored' },
          enabled: false,
          toolApproval: 'ask',
        },
      ],
    });
    const { container, answer } = setup(port);
    await waitFor(() => expect(container.querySelector('[data-mcp-setup-connect]')).not.toBeNull());
    fireEvent.click(container.querySelector('[data-mcp-setup-connect]')!);
    await waitFor(() => expect(answer).toHaveBeenCalledTimes(1));
    expect(port.upsert).not.toHaveBeenCalled();
    expect(port.activate).toHaveBeenCalledWith('research');
  });
});
