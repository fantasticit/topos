/**
 * 输入框扩展三块（design §23.15 v2 修订·偏差 2）：授权行只在这一句交给本插件的收件人时出现，改目录即写成
 * 本插件自己的附注；固定执行会话的身份行与执行目录读本插件自己的绑定，没有绑定就什么都不画。
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { GrantBand } from '@/surface/entries/grant.js';
import { IdentityBand } from '@/surface/entries/identity.js';
import { DirectoryPopover } from '@/surface/entries/directory.js';
import { fakeClient } from '@test/surface/support/fake-client.js';

afterEach(cleanup);

const root = () => document.createElement('div');

describe('授权行', () => {
  it('没有本插件的收件人时不画；有了才画，改目录即写附注', async () => {
    let recipient: unknown = null;
    const { client } = fakeClient({
      platform: {
        'composer.draft': () => ({ addressed: recipient !== null, recipient }),
        'composer.annotate': () => ({ accepted: true }),
      },
      controls: { 'external-agent.list': () => ({ profiles: [], checks: [] }) },
    });
    const view = render(<GrantBand client={client} root={root()} />);
    await waitFor(() => expect(client.call).toHaveBeenCalledWith('composer.draft'));
    expect(document.querySelector('[data-external-grant]')).toBeNull();

    recipient = { id: 'codex', label: 'Codex' };
    view.rerender(<GrantBand client={client} root={root()} />);
    await waitFor(() => expect(document.querySelector('[data-external-grant]')).not.toBeNull(), {
      timeout: 2000,
    });
    await userEvent.click(screen.getByRole('button', { name: '授权范围详情' }));
    await userEvent.click(screen.getByRole('button', { name: /执行目录/u }));
    await userEvent.type(screen.getByLabelText('外部任务执行目录'), '/repo');
    // 草稿每 250ms 轮询一次 composer.draft，会插在 annotate 之后，所以不能断言「最后一次调用」，
    // 而是断言最后一次 annotate 写的是 /repo。
    await waitFor(() => {
      const annotations = client.call.mock.calls.filter(([name]) => name === 'composer.annotate');
      expect(annotations.at(-1)).toEqual(['composer.annotate', { value: { project: '/repo' } }]);
    });
  });
});

describe('固定执行会话的身份与目录', () => {
  function bound(binding: unknown, phase = 'idle') {
    return fakeClient({
      platform: {
        'conversation.current': () => ({ sessionId: 's1', pulse: 1, phase }),
        'workspace.current': () => ({ workspace: { id: 'w1', name: 'w1' } }),
      },
      controls: {
        'external-agent.binding': () => binding,
        'external-agent.list': () => ({
          profiles: [
            { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
          ],
          checks: [],
        }),
      },
    }).client;
  }

  it('身份行说出运行时名与阶段；没有绑定什么都不画', async () => {
    const client = bound({ sessionId: 's1', agent: 'codex', project: '/Users/a/repo' }, 'running');
    render(<IdentityBand client={client} root={root()} />);
    await waitFor(() =>
      expect(document.querySelector('[data-external-identity] strong')?.getAttribute('title')).toBe(
        'Codex',
      ),
    );
    cleanup();
    render(<IdentityBand client={bound(null)} root={root()} />);
    await waitFor(() => expect(document.querySelector('[data-external-identity]')).toBeNull());
  });

  it('执行目录把末端名作为触发钮上的短名上报，浮层里是完整路径', async () => {
    const client = bound({ sessionId: 's1', agent: 'codex', project: '/Users/a/repo' });
    render(<DirectoryPopover client={client} root={root()} />);
    await waitFor(() =>
      expect(client.report).toHaveBeenCalledWith({
        caption: 'repo',
        label: '执行目录：/Users/a/repo',
      }),
    );
    expect(
      document.querySelector('[data-external-directory]')?.getAttribute('data-external-directory'),
    ).toBe('/Users/a/repo');
  });
});
