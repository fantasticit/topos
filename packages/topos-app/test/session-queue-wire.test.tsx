/**
 * **排队条到宿主那条线真的接上了吗。**
 *
 * `composer-queue.test.tsx` 只证明了那个组件**作为一个孤立件**回调对不对。四条 RPC 的
 * 方法名与参数名在那之前一条用例都没有——任何一处打错字，两包三千多条用例一条都不会
 * 红，而现象是「按钮点了没反应」。
 *
 * 这一份钉两头：**出去**那一头是方法名与参数名逐字；**回来**那一头是宿主拒绝时界面要
 * 把理由说出口（`update` 撞上带预先批准的那一项时宿主回 `{ok:false,reason:'preapproved'}`，
 * 而界面若把回执扔了，用户看到的就是编辑框收起、文本没变、屏幕上一个字都没有——
 * `design.md` D7 要防的正是这个）。
 *
 * ## 假宿主那个坑，写在这里免得再踩
 *
 * `createFakeHost` 的 `calls` 是在**它自己的 `call`** 里 push 的。覆盖 `host.call` 去定制
 * 回执时，凡是提前 `return` 的分支都绕过了那次 push——于是 RPC 明明发出去了，`calls`
 * 里却什么都没有，看起来就像「点了没反应」。这条弯路花掉的时间比这段注释长得多。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/App.js';
import { initialState } from '@/app-state.js';
import {
  beginQueuedEdit,
  cancelQueuedEdit,
  promoteQueued,
  removeQueued,
  reorderQueue,
  updateQueued,
} from '@/host-commands.js';

import { createFakeHost } from './fake-host.js';

afterEach(cleanup);

/** 一台把当前会话报成"正在跑"的假宿主；`reply` 用来定制队列那几条的回执。 */
function queueHost(reply: (method: string) => unknown = () => ({ ok: true })) {
  const host = createFakeHost();
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    if (method === 'desktop.settings') {
      return { nameSkipped: true };
    }
    if (method === 'model.list') {
      return { currentId: 'm', profiles: [{ id: 'm' }] };
    }
    if (method === 'workspace.list') {
      return [{ id: 'main', name: 'main' }];
    }
    if (method === 'session.list') {
      return [{ sessionId: 's1', workspaceId: 'main', phase: 'running' }];
    }
    if (method.startsWith('session.queue.')) {
      // **自己记一笔**：这一支不走 `original`，而 `calls` 是在那里 push 的（见文件头）。
      host.calls.push(params === undefined ? { method } : { method, params });
      return reply(method);
    }
    return original(method, params);
  };
  return host;
}

async function settle(): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

const queueCalls = (host: ReturnType<typeof queueHost>) =>
  host.calls.filter((one) => one.method.startsWith('session.queue.'));

const action = (name: string, index = 0): HTMLElement =>
  [...document.querySelectorAll<HTMLElement>(`[data-queue-action="${name}"]`)][
    index
  ] as HTMLElement;

async function renderWithQueue(host: ReturnType<typeof queueHost>): Promise<void> {
  render(
    <App
      bridge={host}
      initial={{
        ...initialState(),
        workspaceId: 'main',
        currentSessionId: 's1',
        route: 'transcript',
      }}
    />,
  );
  await settle();
  await act(async () =>
    host.emit({
      type: 'queue',
      sessionId: 's1',
      items: [
        { id: 'q1', text: '甲', at: 1 },
        { id: 'q2', text: '乙', at: 2 },
      ],
    }),
  );
  await waitFor(() => expect(document.querySelectorAll('[data-queue-item]')).toHaveLength(2));
}

describe('队列那四条 RPC', () => {
  it('方法名与参数名逐字对上——打错一个字，别处一条用例都不会红', async () => {
    const host = queueHost();

    await reorderQueue(host, 's1', ['q2', 'q1']);
    await removeQueued(host, 's1', 'q2');
    await updateQueued(host, 's1', 'q1', '换成别的话');
    await beginQueuedEdit(host, 's1', 'q1');
    await cancelQueuedEdit(host, 's1', 'q1');
    await promoteQueued(host, 's1', 'q1');

    expect(queueCalls(host)).toEqual([
      { method: 'session.queue.reorder', params: { sessionId: 's1', ids: ['q2', 'q1'] } },
      { method: 'session.queue.remove', params: { sessionId: 's1', id: 'q2' } },
      { method: 'session.queue.update', params: { sessionId: 's1', id: 'q1', text: '换成别的话' } },
      { method: 'session.queue.edit.start', params: { sessionId: 's1', id: 'q1' } },
      { method: 'session.queue.edit.cancel', params: { sessionId: 's1', id: 'q1' } },
      { method: 'session.queue.promote', params: { sessionId: 's1', id: 'q1' } },
    ]);
  });

  it('回执认不出形状时当成成功——老宿主对这几条回的是空', async () => {
    const host = queueHost(() => undefined);

    expect(await removeQueued(host, 's1', 'q1')).toEqual({ ok: true });
  });
});

describe('排队条与宿主之间那条线', () => {
  it('快照到了条子就出现；撤下那一项时宿主收到的是它的身份', async () => {
    const user = userEvent.setup();
    const host = queueHost();
    await renderWithQueue(host);

    expect(document.querySelector('[data-queue-bar]')).not.toBeNull();

    await user.click(action('remove', 1));
    await settle();

    expect(host.calls.find((one) => one.method === 'session.queue.remove')?.params).toEqual({
      sessionId: 's1',
      id: 'q2',
    });
  });

  it('拖拽送出去的是全量身份顺序，与宿主那条 RPC 同一种表达', async () => {
    const host = queueHost();
    await renderWithQueue(host);

    const rows = document.querySelectorAll('[data-queue-item]');
    fireEvent.dragStart(rows[0] as Element, {
      dataTransfer: { effectAllowed: '', setData: () => undefined },
    });
    fireEvent.dragOver(rows[1] as Element, { dataTransfer: { dropEffect: '' } });
    fireEvent.drop(rows[1] as Element);
    await settle();

    expect(host.calls.find((one) => one.method === 'session.queue.reorder')?.params).toEqual({
      sessionId: 's1',
      ids: ['q2', 'q1'],
    });
  });

  it('编辑保留队列项，提交后原地更新内容', async () => {
    const user = userEvent.setup();
    const host = queueHost();
    await renderWithQueue(host);

    await user.click(action('edit', 0));
    await settle();

    expect(host.calls.find((one) => one.method === 'session.queue.edit.start')?.params).toEqual({
      sessionId: 's1',
      id: 'q1',
    });
    await waitFor(() =>
      expect((document.querySelector('input[name="text"]') as HTMLInputElement).value).toBe('甲'),
    );

    const editor = document.querySelector('[data-composer-input]') as HTMLElement;
    editor.focus();
    await user.keyboard('改过了{Meta>}{Enter}{/Meta}');
    await settle();

    expect(host.calls.find((one) => one.method === 'session.queue.update')?.params).toEqual({
      sessionId: 's1',
      id: 'q1',
      text: '甲改过了',
    });
  });

  it('开始编辑被拒时不回灌，避免编辑一个已经执行的项目', async () => {
    const user = userEvent.setup();
    const host = queueHost((method) =>
      method === 'session.queue.edit.start'
        ? { ok: false, reason: 'already-dispatched' }
        : { ok: true },
    );
    await renderWithQueue(host);

    await user.click(action('edit', 0));
    await settle();

    expect((document.querySelector('input[name="text"]') as HTMLInputElement).value).toBe('');
    expect(document.querySelector('[data-submit-error]')?.textContent ?? '').not.toBe('');
  });
});
