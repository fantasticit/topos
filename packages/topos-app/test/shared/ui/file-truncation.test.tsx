/**
 * **少显示了就得说出来。**
 *
 * 上限落在宿主那一侧之后，一条产出过六万份文件的会话在屏幕上必然少几件。
 * 静默少显示是本仓明令禁止的形态（`rules/user-facing-copy.md`）：用户会以为产物丢了，
 * 而没有任何一处说得出为什么。
 *
 * **判据是结构不是文案**（`topos/no-presentation-assertion`）：那句交代在不在、
 * 它说的件数对不对、以及"没截断时它必须整块不出现"。措辞改一次不该让这几条转红。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { transcriptFilesOf as transcriptFilesOfEntries } from '@/features/conversation/model/session-files.js';
import {
  applyFrame,
  emptyTranscript,
} from '@/features/conversation/model/transcript/transcript-model.js';
import { TranscriptPane } from '@/features/conversation/ui/transcript/AppTranscript.js';
import { LibraryPane } from '@/features/library/ui/AppLibrary.js';
import { FileTruncationNotice } from '@/shared/ui/FileTruncationNotice.js';
import type { LibraryRow } from '@/platform/host/contracts/artifact-listings.js';
import type { ServerFrame } from '@topos/core/protocol';
import { asFileEntries } from '@/../test/fixtures/file-entries';

const transcriptFilesOf = (rows: Parameters<typeof asFileEntries>[0], sessionId: string | null) =>
  transcriptFilesOfEntries(asFileEntries(rows), sessionId);

afterEach(cleanup);

function rowOf(id: string): LibraryRow {
  return {
    id,
    name: `${id}.md`,
    kind: 'document',
    status: 'available',
    bytes: 1,
    createdAt: 1,
    mediaType: 'text/markdown',
    sessionId: 's1',
    workspaceId: 'w1',
  };
}

function transcriptOf(): ReturnType<typeof emptyTranscript> {
  const one: ServerFrame = {
    v: 2,
    runId: 'r1',
    seq: 1,
    ts: 1,
    kind: 'event',
    event: { type: 'message.delta', channel: 'answer', text: '写好了' },
  } as never;
  return applyFrame(emptyTranscript(), one);
}

describe('降级交代这一块本身', () => {
  it('没少显示就整块不出现——那一刻没什么好说的', () => {
    const view = render(<FileTruncationNotice surface="library" shown={12} omitted={0} />);

    expect(view.container.querySelector('[data-library-truncated]')).toBeNull();
  });

  it('少显示了就说出来，并带着"少了几件"这个数', () => {
    const view = render(<FileTruncationNotice surface="transcript" shown={200} omitted={60_894} />);

    const notice = view.container.querySelector('[data-library-truncated]');
    expect(notice?.getAttribute('data-library-truncated')).toBe('60894');
  });

  it('两处各说各的下一步：转录指去「我的文件」，那一页自己说怎么把数量降下来', () => {
    const transcript = render(
      <FileTruncationNotice surface="transcript" shown={1} omitted={1} />,
    ).container.querySelector('[data-library-truncated-surface]');
    cleanup();
    const library = render(
      <FileTruncationNotice surface="library" shown={1} omitted={1} />,
    ).container.querySelector('[data-library-truncated-surface]');

    expect([
      transcript?.getAttribute('data-library-truncated-surface'),
      library?.getAttribute('data-library-truncated-surface'),
    ]).toEqual(['transcript', 'library']);
  });
});

describe('两处降级交代真的被接上了', () => {
  it('转录顶上说得出这条任务一共产出了多少份', () => {
    const view = render(
      <TranscriptPane
        transcript={transcriptOf()}
        session={undefined}
        files={transcriptFilesOf([rowOf('a1')], null)}
        filesOmitted={60_894}
      />,
    );

    expect(
      view.container
        .querySelector('[data-library-truncated-surface="transcript"]')
        ?.getAttribute('data-library-truncated'),
    ).toBe('60894');
  });

  it('转录里没截断时那句话不出现：它是降级的交代，不是常驻横幅', () => {
    const view = render(
      <TranscriptPane
        transcript={transcriptOf()}
        session={undefined}
        files={transcriptFilesOf([rowOf('a1')], null)}
      />,
    );

    expect(view.container.querySelector('[data-library-truncated]')).toBeNull();
  });

  it('「我的文件」那一页顶上同样说得出', () => {
    const view = render(<LibraryPane items={[rowOf('a1')]} omitted={59_162} />);

    expect(
      view.container
        .querySelector('[data-library-truncated-surface="library"]')
        ?.getAttribute('data-library-truncated'),
    ).toBe('59162');
  });

  it('「我的文件」没截断时不出现', () => {
    const view = render(<LibraryPane items={[rowOf('a1')]} />);

    expect(view.container.querySelector('[data-library-truncated]')).toBeNull();
  });
});
