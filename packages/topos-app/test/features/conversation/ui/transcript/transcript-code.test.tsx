/**
 * 助理围栏代码块：**一块正文，一次高亮，不留空壳**。
 *
 * 曾经的病是 Streamdown 在 markdown 的 `pre` 外再套一层空的高亮壳，短 JSON 下面
 * 空出一整块。当时的修法是拿自制的 `pre` 把整个代码块顶掉——空白治住了，**代码高亮
 * 也一起没了**（满屏代码同一种灰）。现在高亮接回来（`@streamdown/code`），空白由
 * `contain-intrinsic-size` 那条覆盖治。
 *
 * 因此判据回到**意图**上：没有空的 `pre`、正文只出现一次。不再断言"不许存在
 * code-block 元素"——那是把某一版实现写进了用例，而它挡住的正是这次的正确修法。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';

afterEach(() => {
  cleanup();
});

function renderFence(text: string): void {
  render(
    <TranscriptPane
      transcript={{
        lastSeq: 1,
        seen: new Set<string>(),
        rows: [{ id: 'a', kind: 'text', frozen: true, seq: 1, text }],
      }}
      session={undefined}
    />,
  );
}

describe('助理围栏代码块', () => {
  it('只有一块带正文的 pre，不叠空壳', () => {
    renderFence('已连接。\n\n```json\n{"status":"connected"}\n```\n');

    const md = document.querySelector('[data-md]');
    const pres = [...(md?.querySelectorAll('pre') ?? [])];
    expect(pres.filter((pre) => (pre.textContent ?? '').trim() === '')).toHaveLength(0);
    expect(pres).toHaveLength(1);
  });

  it('围栏正文只出现一次——重复一遍就是叠了两层', () => {
    renderFence('```json\n{"status":"connected"}\n```\n');

    const md = document.querySelector('[data-md]');
    const hits = (md?.textContent ?? '').split('"status"').length - 1;
    expect(hits).toBe(1);
  });

  it('代码块交给 Streamdown 的高亮壳——那是 Shiki 挂进来的地方', () => {
    renderFence('```ts\nconst a = 1;\n```\n');

    expect(document.querySelector('[data-streamdown="code-block"]')).not.toBeNull();
  });
});
