/**
 * **接线检查：这四组能力真的从界面走到了宿主。**
 *
 * 本仓库出过一次「有实现、有用例、有导出，全仓零调用者」（`orphanJobsOf`）。
 * 组件级用例只证明"回调被调了"，证明不了那个回调被接在 `App` 上——这一档专门
 * 盯住最后一段线：真点下去，宿主那一端收到了对应的 JSON-RPC 方法。
 */
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { REPLAY_NOTICE_CODES } from '@topos/core/protocol';
import { afterEach, describe, expect, it } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';

import { createFakeHost, FAKE_FILE_METHODS } from '../fake-host.js';
import { pluginListWireOf } from '../plugin-list-wire.js';
import { asFileEntry } from '@/../test/fixtures/file-entries';
import { FILE_OWNER } from '@/../test/fixtures/file-frames';

afterEach(() => {
  cleanup();
});

type FakeHost = ReturnType<typeof createFakeHost>;

async function waitUntil(predicate: () => boolean): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > 5_000) {
      throw new Error('等待条件超时');
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10);
    });
  }
}

const ENABLED_SWITCH = pluginListWireOf([
  {
    id: 'fixture-roster',
    enabled: true,
    selfEnabled: true,
    packageName: '@fixture/plugin-roster',
  },
]);

/**
 * 让假宿主对某几个方法给出想要的回答，其余照旧。
 *
 * **总是给一个工作区**：一个都没有时启动路径压根不会去装载工作区内容
 * （扩展能力、资料库都不会拉），那样测的就不是接线了。
 */
function stub(host: FakeHost, rows: Readonly<Record<string, unknown>>): FakeHost {
  const answers: Record<string, unknown> = {
    'workspace.list': [{ id: 'main', name: 'main' }],
    'session.list-all': rows['session.list'] ?? [],
    ...rows,
  };
  const original = host.call.bind(host);
  host.call = async (method, params) => {
    const reply = await original(method, params);
    if (method === 'plugin.call' && typeof params?.method === 'string') {
      const controlled = answers[params.method];
      if (controlled instanceof Error) {
        throw controlled;
      }
      return controlled ?? reply;
    }
    if (method === 'plugin.list' && !('plugin.list' in answers)) {
      /* 目录里至少有一块启用的能力：一块都没有时那一屏整屏 `return null`。 */
      return [...(reply as unknown[]), ...ENABLED_SWITCH];
    }
    return method in answers ? answers[method] : reply;
  };
  return host;
}

describe('几组能力接到了宿主上', () => {
  it('对话里的文件侧边预览经它的来源在文件管理器中打开所在位置', async () => {
    const user = userEvent.setup();
    const delivered = {
      id: 'report',
      name: '工作汇报.md',
      kind: 'document',
      status: 'available',
      bytes: 12,
      createdAt: 1,
      mediaType: 'text/markdown',
      sessionId: 's1',
      runId: 'run-1',
    };
    const host = stub(createFakeHost(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
      [FAKE_FILE_METHODS.list]: {
        total: 1,
        items: [{ ...asFileEntry(delivered), workspaceId: 'main' }],
      },
      [FAKE_FILE_METHODS.read]: { ...delivered, bytes: 'IyDlt6XkvZzmsYfmiqU=' },
    });
    render(
      <App
        bridge={host}
        initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1' }}
        transcript={{
          lastSeq: 1,
          seen: new Set<string>(),
          rows: [
            {
              id: 'done',
              kind: 'text',
              frozen: true,
              seq: 1,
              text: 'done',
              runId: 'run-1',
            },
          ],
        }}
      />,
    );
    await waitUntil(() => document.querySelector('[data-session-file-card="report"]') !== null);

    /*
     * 产物行本身现在就地展开内嵌预览（`InlineFilePreview.tsx`），侧边那一栏由行上
     * 那枚单独的入口打开——**下载与「在文件管理器中打开」只长在侧栏上**，这条守的
     * 正是后者那条接线，所以点的是那枚入口而不是整行。
     */
    await user.click(document.querySelector('[data-session-file-open="report"]')!);
    await waitUntil(() => document.querySelector('[data-preview-id="report"]') !== null);
    await user.click(
      document.querySelector('[data-preview-id="report"] [aria-label="打开文件位置"]')!,
    );
    await waitUntil(() =>
      host.calls.some(
        (one) => one.method === 'plugin.call' && one.params?.method === FAKE_FILE_METHODS.reveal,
      ),
    );

    expect(
      host.calls.find(
        (one) => one.method === 'plugin.call' && one.params?.method === FAKE_FILE_METHODS.reveal,
      )?.params,
    ).toEqual({
      pluginId: FILE_OWNER,
      method: FAKE_FILE_METHODS.reveal,
      params: { id: 'report', workspaceId: 'main' },
    });
  });

  it('侧栏点归档会问一句 session.archive', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
    });
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-archive-session="s1"]') !== null);

    await user.click(document.querySelector('[data-archive-session="s1"]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'session.archive'));

    expect(host.calls.find((one) => one.method === 'session.archive')?.params?.sessionId).toBe(
      's1',
    );
  });

  it('归档当前任务后回到起始页，但不主动创建任务', async () => {
    const user = userEvent.setup();
    const host = stub(createFakeHost(), {
      'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
    });
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-session="s1"]') !== null);
    await user.click(document.querySelector('[data-session="s1"]')!);
    await waitUntil(() => document.querySelector('[data-main="transcript"]') !== null);

    await user.click(document.querySelector('[data-archive-session="s1"]')!);
    await waitUntil(() => document.querySelector('[data-main="launchpad"]') !== null);

    expect(host.calls.some((one) => one.method === 'session.create')).toBe(false);
    expect(document.querySelector('[data-main]')?.getAttribute('data-session-id')).toBe('');
  });

  it('工作区菜单把重命名与确认后的移除接到宿主', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const host = stub(createFakeHost(), {});
    render(<App bridge={host} />);
    await waitUntil(() => document.querySelector('[data-sidebar-workspace-menu="main"]') !== null);

    await user.click(document.querySelector('[data-sidebar-workspace-menu="main"]')!);
    await user.click(document.querySelector('[data-workspace-action="rename"]')!);
    const input = document.querySelector('[data-workspace-rename-input]')!;
    await user.clear(input);
    await user.type(input, '产品研发');
    await user.click(document.querySelector('[data-workspace-rename-confirm]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'workspace.rename'));

    await user.click(document.querySelector('[data-sidebar-workspace-menu="main"]')!);
    await user.click(document.querySelector('[data-workspace-action="remove"]')!);
    expect(host.calls.some((one) => one.method === 'workspace.remove')).toBe(false);
    await user.click(document.querySelector('[data-workspace-remove-confirm]')!);
    await waitUntil(() => host.calls.some((one) => one.method === 'workspace.remove'));

    expect(host.calls.find((one) => one.method === 'workspace.rename')?.params).toEqual({
      workspaceId: 'main',
      name: '产品研发',
    });
    expect(host.calls.find((one) => one.method === 'workspace.remove')?.params).toEqual({
      workspaceId: 'main',
    });
  });
});

it('离开运行中的会话后，通知从真实宿主状态更新并能打开会话', async () => {
  const user = userEvent.setup();
  const sessions = [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }];
  const host = stub(createFakeHost(), { 'session.list': sessions });
  const view = render(<App bridge={host} />);
  await waitUntil(() => document.querySelector('[data-session="s1"]') !== null);
  await user.click(document.querySelector('[data-session="s1"]')!);
  await waitUntil(() => document.querySelector('[data-main][data-session-id="s1"]') !== null);
  sessions[0]!.phase = 'running';
  act(() => host.emit({ type: 'status', sessionId: 's1', phase: 'running' }));
  await user.click(document.querySelector('[data-open-settings="true"]')!);
  const open = await view.findByRole('button', { name: '查看会话' });
  const notification = open.closest('.ant-notification-notice');
  expect(notification).not.toBeNull();
  await user.click(await view.findByRole('button', { name: '停止任务' }));
  await user.click(await view.findByRole('button', { name: '继续执行' }));
  expect(host.calls.some((entry) => entry.method === 'session.interrupt')).toBe(false);
  await user.click(await view.findByRole('button', { name: '停止任务' }));
  const stops = await view.findAllByRole('button', { name: '停止任务' });
  await user.click(stops.at(-1)!);
  await waitUntil(() => host.calls.some((entry) => entry.method === 'session.interrupt'));
  expect(host.calls.find((entry) => entry.method === 'session.interrupt')?.params).toEqual({
    sessionId: 's1',
  });
  sessions[0]!.phase = 'idle';
  act(() => host.emit({ type: 'status', sessionId: 's1', phase: 'idle', stopped: true }));
  await user.click(await view.findByRole('button', { name: '查看会话' }));
  await waitUntil(() => document.querySelector('[data-main][data-session-id="s1"]') !== null);
});

it('改写后的失败指令恢复到输入框，不调用提交', async () => {
  const user = userEvent.setup();
  const host = stub(createFakeHost(), {
    'session.list': [{ sessionId: 's1', workspaceId: 'main', phase: 'idle' }],
  });
  const view = render(<App bridge={host} />);
  await waitUntil(() => document.querySelector('[data-session="s1"]') !== null);
  await user.click(document.querySelector('[data-session="s1"]')!);
  await waitUntil(() => document.querySelector('[data-main][data-session-id="s1"]') !== null);
  act(() => {
    host.emit({
      type: 'frame',
      sessionId: 's1',
      frame: {
        v: 2,
        seq: 1,
        ts: 1,
        runId: 'user-one',
        kind: 'event',
        event: { type: 'notice', level: 'info', code: REPLAY_NOTICE_CODES.user, message: '编辑前' },
      },
    });
    host.emit({
      type: 'status',
      sessionId: 's1',
      phase: 'idle',
      reason: '执行失败',
      failedUserFrameId: 'user-one',
      failedInputText: '编辑后实际执行的指令',
    });
  });
  await user.click(await view.findByRole('button', { name: '恢复上次指令' }));
  expect((document.activeElement as HTMLElement).textContent).toBe('编辑后实际执行的指令');
  expect(host.calls.some((entry) => entry.method === 'session.submit')).toBe(false);
});
