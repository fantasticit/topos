import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { App } from '@/app/App.js';
import type { ThinkingConfig } from '@topos/core/thinking';
import { readThinkingChoice, saveThinkingChoice } from '@/platform/browser/session-thinking.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);
beforeEach(() => sessionStorage.clear());

function thinkingHost(thinking: ThinkingConfig) {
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
            thinking,
          },
        ],
      };
    }
    return original(method, params);
  };
  return host;
}

it('菜单选择经输入框和应用流程提交，并迁移到新建会话', async () => {
  const host = thinkingHost({
    kind: 'toggle',
    mapping: 'enable_thinking',
    defaultValue: 'enabled',
  });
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

it('已保存的档位被取消后，按钮与键盘都保留草稿，重新选择后可提交', async () => {
  saveThinkingChoice('', null, 'm1', 'high');
  const host = thinkingHost({
    kind: 'levels',
    mapping: 'reasoning_effort',
    defaultValue: 'low',
    options: [
      { value: 'low', enabled: true },
      { value: 'high', enabled: false },
    ],
  });
  const user = userEvent.setup();
  render(<App bridge={host} />);
  await screen.findByRole('button', { name: '思考：请重新选择' });
  const editor = document.querySelector<HTMLElement>('[data-composer] [contenteditable]')!;
  await user.click(editor);
  await user.keyboard('保留这份草稿');
  await user.click(screen.getByRole('button', { name: '发送' }));
  expect(host.calls.filter((call) => call.method === 'session.submit')).toHaveLength(0);
  expect(editor.textContent).toBe('保留这份草稿');
  await user.click(editor);
  await user.keyboard('{Control>}{Enter}{/Control}');
  fireEvent.submit(editor.closest('form')!);
  expect(host.calls.filter((call) => call.method === 'session.submit')).toHaveLength(0);
  expect(editor.textContent).toBe('保留这份草稿');
  await user.click(screen.getByRole('button', { name: '思考：请重新选择' }));
  await user.click(await screen.findByRole('menuitem', { name: 'low' }));
  await user.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() =>
    expect(host.calls.filter((call) => call.method === 'session.submit')).toHaveLength(1),
  );
  expect(host.calls.find((call) => call.method === 'session.submit')?.params).toMatchObject({
    text: '保留这份草稿',
    thinkingValue: 'low',
  });
  expect(editor.textContent).toBe('');
});
