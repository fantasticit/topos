import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { App } from '@/app/App.js';
import { readThinkingChoice } from '@/platform/browser/session-thinking.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);
beforeEach(() => sessionStorage.clear());

it('菜单选择经输入框和应用流程提交，并迁移到新建会话', async () => {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'model.list') {
      return {
        currentId: 'm1',
        channels: [],
        profiles: [
          {
            id: 'm1',
            channelId: 'c1',
            channelDisplayName: '模型渠道',
            displayName: '模型配置',
            remoteModelId: 'native-model',
            purpose: 'chat',
            inputModalities: ['text'],
            outputModalities: ['text'],
            defaults: { purpose: 'chat' },
            references: [],
            available: true,
            thinking: { kind: 'toggle', mapping: 'enable_thinking', defaultValue: 'enabled' },
          },
        ],
      };
    }
    return original(method, params);
  };
  const user = userEvent.setup();
  render(<App bridge={host} />);
  await user.click(await screen.findByRole('button', { name: '思考：开启思考' }));
  await user.click(await screen.findByRole('menuitem', { name: '关闭思考' }));
  const input = document.querySelector<HTMLInputElement>('[name="text"]')!;
  input.value = '继续分析';
  fireEvent.submit(input.closest('form')!);
  await waitFor(() =>
    expect(host.calls.some((call) => call.method === 'session.submit')).toBe(true),
  );
  const submitted = host.calls.find((call) => call.method === 'session.submit')?.params;
  expect(submitted).toMatchObject({
    modelProfileId: 'm1',
    thinkingValue: 'disabled',
    text: '继续分析',
  });
  const created = host.calls.find((call) => call.method === 'session.create')?.params;
  expect(readThinkingChoice(String(created?.workspaceId), String(submitted?.sessionId), 'm1')).toBe(
    'disabled',
  );
});
