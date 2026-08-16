import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { TranscriptPane } from '@/AppTranscript.js';

afterEach(() => {
  cleanup();
});

describe('用户历史 mention', () => {
  it('用户行里的 @skill{research} 画成 mention 节点', async () => {
    render(
      <TranscriptPane
        transcript={{
          rows: [
            {
              id: 'u1',
              kind: 'text',
              frozen: true,
              role: 'user',
              text: '@skill{research} 你好',
              seq: 1,
            },
          ],
          lastSeq: 1,
          seen: new Set([1]),
        }}
        session={undefined}
      />,
    );
    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-role="user"] [data-mention-kind="skill"][data-mention-id="research"]',
        ),
      ).not.toBeNull();
    });
  });

  it('旧日志 /research 你好 仍能画出技能芯片', async () => {
    render(
      <TranscriptPane
        transcript={{
          rows: [
            {
              id: 'u1',
              kind: 'text',
              frozen: true,
              role: 'user',
              text: '/research 你好',
              seq: 1,
            },
          ],
          lastSeq: 1,
          seen: new Set([1]),
        }}
        session={undefined}
      />,
    );
    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-role="user"] [data-mention-id="research"], [data-role="user"] [data-skill-capsule="research"]',
        ),
      ).not.toBeNull();
    });
  });
});
