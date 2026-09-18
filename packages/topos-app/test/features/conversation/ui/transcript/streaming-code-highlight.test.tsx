/**
 * **一轮回复还在进行，代码块就不高亮；整轮收场，一次上色。**
 *
 * ## 用户报的现象
 *
 * 「模型还在回复消息的时候 codeblock 不要高亮，否则会闪烁。」
 *
 * ## 根因（两条，jsdom 里逐帧复现过）
 *
 * 1. 上色的判据是**这一段**定稿（`message.end`），不是**这一轮**收场。一轮回复里正文常被
 *    工具调用切成几段：前一段一定稿，Markdown 就从流式切到静态——整块代码卸载重挂，先以
 *    纯文本出现，一拍之后再上色——而模型此刻还在往下说。
 * 2. 更早那一版里，新内容每来一个 delta，已经上好色的代码块都被卸载重挂一次
 *    （实测 6 个 delta 6 次），每次都先闪回纯文本。那一条随 `MarkdownBody` 的 memo
 *    修复消失，这里钉住它不回来。
 *
 * ## 判据
 *
 * 上不上色看正文容器上的判定（`data-md-highlight`），收场后真的上了色看
 * `@streamdown/code` 的 `highlight` 有没有被调，重挂看代码块元素被卸载了几次。与颜色、
 * 与墙钟都无关。
 */
import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { UiSession } from '@/features/conversation/model/session.js';
import type { GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

const highlights = vi.hoisted(() => ({ count: 0 }));

vi.mock('@streamdown/code', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@streamdown/code')>();
  return {
    ...actual,
    createCodePlugin: (...args: Parameters<typeof actual.createCodePlugin>) => {
      const plugin = actual.createCodePlugin(...args);
      return {
        ...plugin,
        highlight: (...call: Parameters<typeof plugin.highlight>) => {
          highlights.count += 1;
          return plugin.highlight(...call);
        },
      };
    },
  };
});

const { TranscriptPane } = await import('@/features/conversation/ui/transcript/AppTranscript.js');

afterEach(() => {
  cleanup();
  highlights.count = 0;
});

const USER: GuiRow = {
  id: 'u',
  kind: 'text',
  role: 'user',
  frozen: true,
  seq: 1,
  text: '写段代码',
};
const FIRST: GuiRow = {
  id: 'r1-text-2',
  kind: 'text',
  role: 'assistant',
  runId: 'r1',
  frozen: true,
  seq: 2,
  text: '好的：\n\n```ts\nconst a: number = 1;\n```\n',
};
const TOOL: GuiRow = {
  id: 'r1-tool-3',
  kind: 'tool',
  runId: 'r1',
  frozen: true,
  seq: 3,
  name: 'Read',
  status: 'ok',
};

function second(text: string): GuiRow {
  return {
    id: 'r1-text-4',
    kind: 'text',
    role: 'assistant',
    runId: 'r1',
    frozen: false,
    seq: 4,
    text,
  };
}

function session(phase: UiSession['phase']): UiSession {
  return { sessionId: 's1', workspaceId: 'w', phase, pendingRequests: [] };
}

function pane(rows: readonly GuiRow[], phase: UiSession['phase']) {
  return (
    <TranscriptPane
      transcript={{ rows, lastSeq: rows.length, seen: new Set<string>() }}
      session={session(phase)}
    />
  );
}

/*
 * 判据落在「决定上不上色」那一层（`data-md-highlight`），不数真插件的调用：高亮要等
 * 代码块进视野、插件分包加载完才真正发起，发生在断言之后，数调用次数恒为 0、没有
 * 区分力（独立审查做变异时，把这项修复整个删掉它照样绿）。
 */
/** 助手正文各段的上色判定，按出现顺序。 */
function decisions(): readonly (string | null)[] {
  return [...document.querySelectorAll('[data-md-highlight]')].map((node) =>
    node.getAttribute('data-md-highlight'),
  );
}

it('前一段已定稿、这一轮还在进行：代码块推迟上色', () => {
  const view = render(pane([USER, FIRST, TOOL, second('接下来')], 'running'));
  expect(decisions()).toEqual(['deferred', 'deferred']);
  // 同一套装置在收场之后确实会放行——否则上面那条断言说明不了任何事。
  view.rerender(pane([USER, FIRST, TOOL, { ...second('接下来。'), frozen: true }], 'idle'));
  expect(decisions()).toEqual(['ready', 'ready']);
});

it('这一轮收场之后，代码块才上色', async () => {
  const view = render(pane([USER, FIRST, TOOL, second('接下来')], 'running'));
  view.rerender(pane([USER, FIRST, TOOL, { ...second('接下来。'), frozen: true }], 'idle'));
  await waitFor(() => expect(highlights.count).toBeGreaterThan(0));
});

it('新一轮流式期间，上一轮已经上色的代码块不被卸载重挂', async () => {
  const earlier: GuiRow[] = [
    USER,
    FIRST,
    { id: 'u2', kind: 'text', role: 'user', frozen: true, seq: 5, text: '再解释一下' },
  ];
  const later = (text: string): GuiRow => ({
    id: 'r2-text-6',
    kind: 'text',
    role: 'assistant',
    runId: 'r2',
    frozen: false,
    seq: 6,
    text,
  });
  const view = render(pane([...earlier, later('好')], 'running'));
  await waitFor(() => expect(highlights.count).toBeGreaterThan(0));
  let removals = 0;
  const count = (records: readonly MutationRecord[]) => {
    for (const record of records) {
      record.removedNodes.forEach((node) => {
        if (
          node instanceof HTMLElement &&
          (node.matches('[data-streamdown="code-block"]') ||
            node.querySelector('[data-streamdown="code-block"]') !== null)
        ) {
          removals += 1;
        }
      });
    }
  };
  const observer = new MutationObserver(count);
  observer.observe(view.container, { subtree: true, childList: true });
  for (const text of ['好的', '好的，这段', '好的，这段代码', '好的，这段代码声明了']) {
    view.rerender(pane([...earlier, later(text)], 'running'));
  }
  // 回调是异步投递的；断开前把还没投递的那批取出来一起数，否则永远数到 0。
  count(observer.takeRecords());
  observer.disconnect();
  expect(removals).toBe(0);
});

it('正在写的这一段里，已经写完的代码块不随后续 delta 卸载重挂', () => {
  const head = '好的：\n\n```ts\nconst a: number = 1;\n```\n\n';
  const view = render(pane([USER, second(head)], 'running'));
  let removals = 0;
  const count = (records: readonly MutationRecord[]) => {
    for (const record of records) {
      record.removedNodes.forEach((node) => {
        if (
          node instanceof HTMLElement &&
          (node.matches('[data-streamdown="code-block"]') ||
            node.querySelector('[data-streamdown="code-block"]') !== null)
        ) {
          removals += 1;
        }
      });
    }
  };
  const observer = new MutationObserver(count);
  observer.observe(view.container, { subtree: true, childList: true });
  for (const tail of ['这', '这段', '这段代码', '这段代码声明了']) {
    view.rerender(pane([USER, second(head + tail)], 'running'));
  }
  count(observer.takeRecords());
  observer.disconnect();
  expect(document.querySelector('[data-streamdown="code-block"]')).not.toBeNull();
  expect(removals).toBe(0);
});
