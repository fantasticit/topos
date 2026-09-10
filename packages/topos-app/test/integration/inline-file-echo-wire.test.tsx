/**
 * **接线机检**：组合根有没有真的把「取一件产物的内容」交到转录那一层。
 *
 * 内嵌文件卡本身在 `inline-file-echo.test.tsx` 里逐条测过。这一条只回答另一个问题——
 * 那个口子从 `App` 一路传下去了没有。`rules/tdd-workflow.md` 的 Wire 一步守的正是这件事：
 * 组件写完、用例全绿、全仓零调用者的形态本仓真出现过。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { App } from '@/app/App.js';
import { initialState } from '@/app/composition/app-state.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { createFakeHost } from '../fake-host.js';

afterEach(cleanup);

it('转录里的产物行拿到了取件口，因此画的是可展开的内嵌文件卡', async () => {
  const transcript = applyFrame(emptyTranscript(), {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: {
      type: 'artifact.published',
      artifact: {
        id: 'a1',
        name: 'src/answer.ts',
        kind: 'code',
        mediaType: 'text/plain',
        bytes: 18,
        digest: 'sha256-a1',
        createdAt: 1,
        labels: [],
        origin: { runId: 'r1' },
        locator: 'blob://a1',
      },
    },
  } as never);
  const retrieve = vi.fn(async () =>
    Promise.resolve({ mediaType: 'text/plain', bytes: btoa('const answer = 42;') }),
  );

  render(
    <App
      bridge={createFakeHost()}
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={transcript}
      onRetrieve={retrieve}
    />,
  );

  await waitFor(() => {
    expect(document.querySelector('[data-inline-file="a1"]')).not.toBeNull();
  });
});

/*
 * **同一份内容同一时刻只出现一份预览。**
 *
 * 转录这一层此前有两套互不知情的预览状态：工作区级那份（`use-workspace-navigation.ts`
 * 的 `setTranscriptPreview`）与转录本地那份（`AppTranscript.tsx` 的 `setPreview`）。
 * 而 `mentionFileOpener` 把两个**都开**——先 `props.onOpenFile?.(id)`，再
 * `openLibraryRow(..., setPreview, ...)`。用户点一次「放大」得到两块一模一样的面板。
 *
 * 内嵌卡自己那条互斥（`inline-file-state.ts` 的 `expand`/`openSide`）只认得本地那一份，
 * 因此永远不触发——它在组件孤立态的用例里全绿，而产线上一次都没生效。**这一条因此
 * 必须站在 `App` 这一层问**：屏幕上到底有几块预览。
 *
 * 顺带守住转录列的宽度：栅格靠 `data-preview-open` 换档，两份状态各开各的时，
 * 关掉其中一份另一份还立着，列宽就再也收不回来。
 */
it('点开内嵌卡再放大，屏幕上只有一份预览，收起后列宽回得去', async () => {
  const transcript = applyFrame(emptyTranscript(), {
    v: 1,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: {
      type: 'artifact.published',
      artifact: {
        id: 'a1',
        name: 'src/answer.ts',
        kind: 'code',
        mediaType: 'text/plain',
        bytes: 18,
        digest: 'sha256-a1',
        createdAt: 1,
        labels: [],
        origin: { runId: 'r1' },
        locator: 'blob://a1',
      },
    },
  } as never);
  const retrieve = vi.fn(async () =>
    Promise.resolve({ mediaType: 'text/plain', bytes: btoa('const answer = 42;') }),
  );

  render(
    <App
      bridge={createFakeHost()}
      initial={{ ...initialState(), route: 'transcript', currentSessionId: 's1', workspaceId: 'w' }}
      transcript={transcript}
      onRetrieve={retrieve}
    />,
  );

  const card = await waitFor(() => {
    const found = document.querySelector('[data-inline-file="a1"]');
    expect(found).not.toBeNull();
    return found as HTMLElement;
  });

  const zoom = card.querySelector<HTMLElement>('[data-inline-file-zoom]');
  expect(zoom).not.toBeNull();
  zoom?.click();

  await waitFor(() => {
    expect(document.querySelectorAll('[data-preview-overlay]').length).toBe(1);
  });

  /*
   * 列宽这一半要单独断：只数面板数量的话，"两块面板各占一半栅格、关掉一块另一块还
   * 立着"这个形态照样能蒙混过去——用户报的正是宽度收不回，不是面板多。
   */
  const shell = document.querySelector('[data-transcript-preview-open]');
  expect(shell?.getAttribute('data-transcript-preview-open')).toBe('true');

  document.querySelector<HTMLElement>('[data-preview-overlay] [aria-label="关闭预览"]')?.click();

  await waitFor(() => {
    expect(document.querySelectorAll('[data-preview-overlay]').length).toBe(0);
    expect(
      document
        .querySelector('[data-transcript-preview-open]')
        ?.getAttribute('data-transcript-preview-open'),
    ).toBe('false');
  });
});
