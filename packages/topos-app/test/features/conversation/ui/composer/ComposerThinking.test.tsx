import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ComposerThinking } from '@/features/conversation/ui/composer/ComposerThinking.js';
import { submitTurn } from '@/features/conversation/data/session-commands.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
afterEach(cleanup);

describe('对话思考菜单', () => {
  it('档位、模型默认和模型设置触发各自操作', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onConfigure = vi.fn();
    render(
      <ComposerThinking
        config={{
          kind: 'levels',
          mapping: 'reasoning_effort',
          defaultValue: 'high',
          options: [
            { value: 'high', enabled: true },
            { value: 'ultra', enabled: true },
            { value: 'low', enabled: false },
          ],
        }}
        value={undefined}
        onChange={onChange}
        onConfigure={onConfigure}
      />,
    );
    await user.click(screen.getByRole('button'));
    await user.click(await screen.findByRole('menuitem', { name: 'ultra' }));
    expect(onChange).toHaveBeenLastCalledWith('ultra');
    await user.click(screen.getByRole('button'));
    await user.click(await screen.findByRole('menuitem', { name: /跟随模型默认/ }));
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    await user.click(screen.getByRole('button'));
    await user.click(await screen.findByRole('menuitem', { name: '模型设置…' }));
    expect(onConfigure).toHaveBeenCalledOnce();
  });

  it('更换模型后只发送新模型的开关值', async () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <ComposerThinking
        config={{ kind: 'fixed' }}
        value={undefined}
        onChange={onChange}
        onConfigure={() => undefined}
      />,
    );
    rerender(
      <ComposerThinking
        config={{ kind: 'toggle', mapping: 'enable_thinking', defaultValue: 'enabled' }}
        value={undefined}
        onChange={onChange}
        onConfigure={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole('button'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '关闭思考' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('disabled'));
  });

  it('提交仅传选择值，跟随默认时省略覆盖字段', async () => {
    const call = vi.fn().mockResolvedValue({});
    const bridge = { call } as unknown as HostBridge;
    await submitTurn(bridge, 's1', '继续', 'read-only', 'a', 'ultra');
    expect(call).toHaveBeenLastCalledWith('session.submit', {
      sessionId: 's1',
      text: '继续',
      sandboxMode: 'read-only',
      modelProfileId: 'a',
      thinkingValue: 'ultra',
    });
    await submitTurn(bridge, 's1', '继续', 'read-only', 'a');
    expect(call).toHaveBeenLastCalledWith('session.submit', {
      sessionId: 's1',
      text: '继续',
      sandboxMode: 'read-only',
      modelProfileId: 'a',
    });
  });
});
