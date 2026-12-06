/**
 * U07 本轮改动卡：各状态可达——默认（同一时刻只展开一行）、撤销先确认、撤销后可重新应用、
 * 部分可撤销、无法完整记录与并发不摆撤销按钮、写失败就地重试、不在任务会话里不摆卡。
 *
 * 宿主用一个按方法应答的假桥替身；断言落在调用与结构标记上，不断言文案。
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

import type {
  TurnChangeFile,
  TurnChangeSummary,
  TurnChangeView,
} from '@/features/conversation/model/turn-changes.js';
import { TaskRuntimeProvider } from '@/features/conversation/ui/tasks/TaskRuntime.js';
import {
  TaskSessionContext,
  type TaskSessionPort,
} from '@/features/conversation/ui/tasks/task-session-context.js';
import { TurnChangesCard } from '@/features/conversation/ui/transcript/TurnChangesCard.js';
import { TurnChangesProvider } from '@/features/conversation/ui/transcript/turn-changes-context.js';
import type { HostBridge } from '@/platform/host/contracts/host-bridge.js';
import { RpcError } from '@/platform/host/rpc-client.js';

afterEach(cleanup);

const FILES: TurnChangeFile[] = [
  {
    path: 'docs/install.md',
    kind: 'modified',
    before: 'a\nb\n',
    after: 'a\nc\n',
    textual: true,
    skipped: false,
  },
  {
    path: 'docs/new.md',
    kind: 'created',
    before: null,
    after: 'x\n',
    textual: true,
    skipped: false,
  },
];

interface FakeHost {
  readonly call: ReturnType<typeof vi.fn>;
  failNextRevert(path: string): void;
}

function fakeHost(
  summary: Omit<TurnChangeSummary, 'runId' | 'fileCount' | 'state'>,
  files = FILES,
) {
  let state: TurnChangeSummary['state'] = 'applied';
  let failure: string | undefined;
  const view = (): TurnChangeView => ({ runId: 'r1', state, ...summary, files });
  const call = vi.fn(async (method: string) => {
    if (method === 'session.changes.list') {
      return { turns: [{ runId: 'r1', fileCount: files.length, state, ...summary }] };
    }
    if (method === 'session.changes.revert' && failure !== undefined) {
      const path = failure;
      failure = undefined;
      throw new RpcError(-32000, 'write failed', { code: 'TURN_CHANGES_WRITE_FAILED', path });
    }
    if (method === 'session.changes.revert') {
      state = 'reverted';
    }
    if (method === 'session.changes.reapply') {
      state = 'applied';
    }
    return view();
  });
  const host: FakeHost = {
    call,
    failNextRevert(path) {
      failure = path;
    },
  };
  return host;
}

const session: TaskSessionPort = {
  ref: { workspaceId: 'w1', sessionId: 's1' },
  rows: [],
  modelProfileId: null,
  sandboxMode: 'workspace-write',
  phase: 'idle',
  sessions: [],
  replace: () => undefined,
};

function mount(
  host: FakeHost,
  inSession = true,
  card: ReactNode = (
    <TurnChangesProvider>
      <TurnChangesCard runId="r1" />
    </TurnChangesProvider>
  ),
) {
  const view = render(
    <TaskRuntimeProvider
      bridge={{ call: host.call } as unknown as HostBridge}
      workspaceId="w1"
      workspaces={[]}
      refresh={async () => undefined}
      open={() => undefined}
      create={async () => undefined}
      select={async () => undefined}
      prefill={() => undefined}
      configureModel={() => undefined}
      modelReady
    >
      {inSession ? (
        <TaskSessionContext.Provider value={session}>{card}</TaskSessionContext.Provider>
      ) : (
        card
      )}
    </TaskRuntimeProvider>,
  );
  const q = <T extends Element = HTMLElement>(selector: string) =>
    view.container.querySelector<T & Element>(selector) as unknown as T | null;
  return { view, q };
}

const methods = (host: FakeHost) => host.call.mock.calls.map(([method]) => method as string);

describe('本轮改动卡', () => {
  it('默认：列出文件，点开一行显示差异，点另一行时前一行收起', async () => {
    const host = fakeHost({ complete: true, concurrent: false });
    const { q } = mount(host);
    await waitFor(() => expect(q('[data-turn-change-file="docs/new.md"]')).not.toBeNull());
    expect(q('[data-turn-change-revert]')).not.toBeNull();

    const rows = () => [
      ...document.querySelectorAll<HTMLButtonElement>('[data-turn-change-file] button'),
    ];
    fireEvent.click(rows()[0]!);
    expect(rows()[0]!.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[data-turn-change-diff]')).toHaveLength(1);
    fireEvent.click(rows()[1]!);
    expect(rows()[0]!.getAttribute('aria-expanded')).toBe('false');
    expect(rows()[1]!.getAttribute('aria-expanded')).toBe('true');
    expect(document.querySelectorAll('[data-turn-change-diff]')).toHaveLength(1);
  });

  it('撤销先确认；确认后变为已撤销，可重新应用', async () => {
    const host = fakeHost({ complete: true, concurrent: false });
    const { q } = mount(host);
    await waitFor(() => expect(q('[data-turn-change-file]')).not.toBeNull());

    fireEvent.click(q('[data-turn-change-revert]')!);
    expect(methods(host)).not.toContain('session.changes.revert');
    const confirm = await waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-dialog-submit="true"]');
      expect(button).not.toBeNull();
      return button!;
    });
    await act(async () => {
      fireEvent.click(confirm);
    });
    await waitFor(() => expect(q('[data-turn-change-state="reverted"]')).not.toBeNull());
    expect(methods(host).filter((one) => one === 'session.changes.revert')).toHaveLength(1);

    await act(async () => {
      fireEvent.click(q('[data-turn-change-reapply]')!);
    });
    await waitFor(() => expect(q('[data-turn-change-revert]')).not.toBeNull());
    expect(methods(host)).toContain('session.changes.reapply');
  });

  it('确认弹窗按 Esc 取消，不撤销', async () => {
    const host = fakeHost({ complete: true, concurrent: false });
    const { q } = mount(host);
    await waitFor(() => expect(q('[data-turn-change-file]')).not.toBeNull());
    fireEvent.click(q('[data-turn-change-revert]')!);
    const dialog = await waitFor(() => {
      const found = document.querySelector('[role="dialog"]');
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.keyDown(dialog, { key: 'Escape', code: 'Escape', keyCode: 27 });
    await waitFor(() =>
      expect(
        document.querySelector('.ant-modal-wrap:not([style*="display: none"]) [role="dialog"]'),
      ).toBeNull(),
    );
    expect(methods(host)).not.toContain('session.changes.revert');
  });

  it('本轮之后又被改过的文件标为跳过，并说明跳过几个', async () => {
    const host = fakeHost({ complete: true, concurrent: false }, [
      FILES[0]!,
      { ...FILES[1]!, skipped: true },
    ]);
    const { q } = mount(host);
    await waitFor(() => expect(q('[data-turn-change-note="skipped"]')).not.toBeNull());
    expect(q('[data-turn-change-file="docs/new.md"] [data-file-skipped]')).not.toBeNull();
    expect(q('[data-turn-change-file="docs/install.md"] [data-file-skipped]')).toBeNull();
    expect(q('[data-turn-change-revert]')).not.toBeNull();
  });

  it('无法完整记录：说明撤销不可用，不摆撤销按钮', async () => {
    const host = fakeHost({ complete: false, concurrent: false }, []);
    const { q } = mount(host);
    await waitFor(() => expect(q('[data-turn-change-note="incomplete"]')).not.toBeNull());
    expect(q('[data-turn-change-revert]')).toBeNull();
    expect(q('[data-turn-change-note="concurrent"]')).toBeNull();
  });

  it('并发改动：两句说明都在，不摆撤销按钮', async () => {
    const host = fakeHost({ complete: true, concurrent: true });
    const { q } = mount(host);
    await waitFor(() => expect(q('[data-turn-change-note="concurrent"]')).not.toBeNull());
    expect(q('[data-turn-change-note="incomplete"]')).not.toBeNull();
    expect(q('[data-turn-change-revert]')).toBeNull();
  });

  it('撤销写不进文件：就地给出失败与重试，重试成功后变为已撤销', async () => {
    const host = fakeHost({ complete: true, concurrent: false });
    host.failNextRevert('docs/install.md');
    const { q } = mount(host);
    await waitFor(() => expect(q('[data-turn-change-file]')).not.toBeNull());
    fireEvent.click(q('[data-turn-change-revert]')!);
    const confirm = await waitFor(() => {
      const button = document.querySelector<HTMLButtonElement>('[data-dialog-submit="true"]');
      expect(button).not.toBeNull();
      return button!;
    });
    await act(async () => {
      fireEvent.click(confirm);
    });
    await waitFor(() => expect(q('[data-turn-change-failure="revert"]')).not.toBeNull());
    expect(q('[data-turn-change-failure="revert"] [role="alert"]')).not.toBeNull();

    await act(async () => {
      fireEvent.click(q('[data-turn-change-retry]')!);
    });
    await waitFor(() => expect(q('[data-turn-change-state="reverted"]')).not.toBeNull());
    expect(q('[data-turn-change-failure]')).toBeNull();
  });

  it('不在任务会话里：不摆卡，也不去取', async () => {
    const host = fakeHost({ complete: true, concurrent: false });
    const { q } = mount(host, false);
    await act(async () => undefined);
    expect(q('[data-turn-changes]')).toBeNull();
    expect(host.call).not.toHaveBeenCalled();
  });
});

describe('转录里的接线', () => {
  const user: GuiRow = { id: 'u1', kind: 'text', role: 'user', text: '问', seq: 1, frozen: true };
  const answer = (runId: string): GuiRow => ({
    id: 'a1',
    kind: 'text',
    role: 'assistant',
    text: '答',
    seq: 2,
    frozen: true,
    runId,
  });
  const SESSION = {
    sessionId: 's1',
    workspaceId: 'w1',
    phase: 'idle' as const,
    pendingRequests: [],
  };

  it('实时的一轮：卡片挂在帧头标识对应的那一轮回复末尾', async () => {
    const host = fakeHost({ complete: true, concurrent: false });
    const { q } = mount(
      host,
      true,
      <TranscriptPane
        transcript={{ rows: [user, answer('r1')], lastSeq: 2, seen: new Set() }}
        session={SESSION}
      />,
    );
    await waitFor(() =>
      expect(q('[data-role="assistant"] [data-turn-changes="r1"]')).not.toBeNull(),
    );
  });

  it('回放的一轮：按历史对齐的原运行标识找卡，不认回放现编的标识', async () => {
    const host = fakeHost({ complete: true, concurrent: false });
    const { q } = mount(
      host,
      true,
      <TranscriptPane
        transcript={{ rows: [user, answer('replay-0')], lastSeq: 2, seen: new Set() }}
        session={SESSION}
        historicalRunIds={['r1']}
      />,
    );
    await waitFor(() =>
      expect(q('[data-role="assistant"] [data-turn-changes="r1"]')).not.toBeNull(),
    );
  });
});
