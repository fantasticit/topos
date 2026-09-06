/**
 * **接线**：策略与投递各自都对，但没人调它们的话，用户照样收不到通知。
 *
 * 两条断言各挡一半：
 *
 *  1. **钩子真的会响**——真渲染、真跑 effect、真经 `deliverNotification` 投出去，
 *     并且窗口焦点与上一份快照都由用例控住。
 *  2. **`App` 真的调了它**。本仓反复出过「有实现、有用例、有导出，全仓零调用者」
 *     这个形态（`orphanJobsOf`、`createPluginHost`、`visionSeamOf` 三次），
 *     而它一次都没被任何行为用例逮到过——因为那种代码从行为上看就是不存在。
 *
 * 为什么不从 `App` 那一侧驱动状态：`initial` 只在首次求值，`rerender` 改不了它；
 * 要真推一次会话跃迁得走假宿主的事件信封。那条路测的是**宿主协议**，
 * 与"通知接没接上"是两件事，混在一起坏了也说不清是谁坏了。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useSessionNotifications } from '@/app/composition/use-notify.js';
import { type UiSession } from '@/features/conversation/model/session.js';
import type { NotifyPayload } from '@/platform/desktop/notify.js';

const srcDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src');

let sent: NotifyPayload[] = [];
let focused = false;
const realHasFocus = document.hasFocus.bind(document);

beforeEach(() => {
  sent = [];
  focused = false;
  window.__TOPOS_NOTIFY = (payload) => {
    sent.push(payload);
  };
  // jsdom 里 `hasFocus` 恒为真；而"在不在前台"是这条能力的第一判据，必须能控。
  document.hasFocus = () => focused;
});

afterEach(() => {
  cleanup();
  delete window.__TOPOS_NOTIFY;
  document.hasFocus = realHasFocus;
});

function session(sessionId: string, phase: UiSession['phase']): UiSession {
  return {
    sessionId,
    workspaceId: 'ws',
    phase,
    pendingRequests: [],
    preview: '调研万科',
  } as UiSession;
}

function Harness(props: { readonly sessions: readonly UiSession[]; readonly enabled?: boolean }) {
  useSessionNotifications(props.sessions, props.enabled ?? true);
  return null;
}

describe('钩子真的会响', () => {
  it('后台时任务停下来等批准，弹一条', async () => {
    const view = render(<Harness sessions={[session('s1', 'running')]} />);

    view.rerender(<Harness sessions={[session('s1', 'needs-input')]} />);

    await waitFor(() => {
      expect(sent.map((one) => one.body)).toEqual(['调研万科']);
    });
    expect(sent[0]?.title).toContain('确认');
  });

  it('后台时任务跑完，弹一条', async () => {
    const view = render(<Harness sessions={[session('s1', 'running')]} />);

    view.rerender(<Harness sessions={[session('s1', 'idle')]} />);

    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });
  });

  it('前台时同一次跃迁一条都不弹', async () => {
    focused = true;
    const view = render(<Harness sessions={[session('s1', 'running')]} />);

    view.rerender(<Harness sessions={[session('s1', 'needs-input')]} />);

    await settle();
    expect(sent).toEqual([]);
  });

  it('首屏拿到一堆历史会话不炸通知', async () => {
    render(<Harness sessions={[session('s1', 'error'), session('s2', 'idle')]} />);

    await settle();
    expect(sent).toEqual([]);
  });

  it('同一个状态又推一遍不重复弹', async () => {
    const view = render(<Harness sessions={[session('s1', 'running')]} />);
    view.rerender(<Harness sessions={[session('s1', 'needs-input')]} />);
    await waitFor(() => {
      expect(sent).toHaveLength(1);
    });

    view.rerender(<Harness sessions={[session('s1', 'needs-input')]} />);

    await settle();
    expect(sent).toHaveLength(1);
  });

  it('关闭期间仍推进快照，重新开启后不补发旧状态', async () => {
    const view = render(<Harness sessions={[session('s1', 'running')]} enabled />);
    view.rerender(<Harness sessions={[session('s1', 'idle')]} enabled={false} />);
    view.rerender(<Harness sessions={[session('s1', 'idle')]} enabled />);

    await settle();
    expect(sent).toEqual([]);
  });
});

describe('App 真的调了它', () => {
  it('不是一条零调用者的能力', () => {
    const app = readFileSync(path.join(srcDir, 'app/composition/AppWorkspace.tsx'), 'utf8').replace(
      /\/\*[\s\S]*?\*\//g,
      '',
    );

    expect(app).toContain('useSessionNotifications(');
  });
});

/** 让 effect 与微任务跑完。**不是拿它当等待**——断言的是"这段时间里什么都没发生"。 */
async function settle(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}
