/**
 * 助理围栏代码块不该叠一层空壳。
 *
 * Streamdown 会在 markdown 的 `pre` 里再套一块高亮器；空的那层会占出一整块
 * 空白，把短 JSON 挤到顶部。判据是结构：只许有一块带正文的 pre。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/AppTranscript.js';

afterEach(() => {
  cleanup();
});

describe('助理围栏代码块', () => {
  it('只有一块带正文的 pre，不叠空壳', () => {
    render(
      <TranscriptPane
        transcript={{
          lastSeq: 1,
          seen: new Set([1]),
          rows: [
            {
              id: 'a',
              kind: 'text',
              frozen: true,
              seq: 1,
              text: '已连接。\n\n```json\n{"status":"connected"}\n```\n',
            },
          ],
        }}
        session={undefined}
      />,
    );
    const md = document.querySelector('[data-md]');
    const pres = [...(md?.querySelectorAll('pre') ?? [])];
    expect(pres.filter((pre) => (pre.textContent ?? '').trim() === '')).toHaveLength(0);
    expect(pres).toHaveLength(1);
    expect(document.querySelector('[data-streamdown="code-block"]')).toBeNull();
  });
});
