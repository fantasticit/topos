import { cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { TranscriptPane } from '@/AppTranscript.js';
import { PluginRouteOutlet } from '@/ui-extensions.js';
import { useState } from 'react';
import type { TranscriptState } from '@/transcript-model.js';

afterEach(() => {
  cleanup();
});

function userTranscript(text: string): TranscriptState {
  return {
    rows: [
      {
        id: 'u1',
        kind: 'text',
        frozen: true,
        role: 'user',
        text,
        seq: 1,
      },
    ],
    lastSeq: 1,
    seen: new Set<string>(),
  };
}

describe('用户历史 mention', () => {
  it('用户行里的 @skill{research} 画成 mention 节点', async () => {
    render(
      <TranscriptPane transcript={userTranscript('@skill{research} 你好')} session={undefined} />,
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
    render(<TranscriptPane transcript={userTranscript('/research 你好')} session={undefined} />);
    await waitFor(() => {
      expect(
        document.querySelector(
          '[data-role="user"] [data-mention-id="research"], [data-role="user"] [data-skill-capsule="research"]',
        ),
      ).not.toBeNull();
    });
  });

  it('有回调时历史 file 芯片可点并把 id 交出去', async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    render(
      <TranscriptPane
        transcript={userTranscript('@file{a1|notes.bin}')}
        session={undefined}
        uiServices={() => ({
          navigation: {
            compose: () => undefined,
            openSettings: () => undefined,
            openRoute: onOpenFile,
          },
        })}
      />,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-mention-kind="file"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-mention-kind="file"]')!);
    expect(onOpenFile).toHaveBeenCalledWith('plugin:@topos/plugin-artifact:library', {
      artifactId: 'a1',
    });
  });

  it('没有回调时历史 file 芯片不可点', async () => {
    render(
      <TranscriptPane transcript={userTranscript('@file{a1|notes.bin}')} session={undefined} />,
    );
    await waitFor(() => {
      expect(document.querySelector('[data-mention-kind="file"]')).not.toBeNull();
    });
    expect(
      document.querySelector('[data-mention-kind="file"]')?.getAttribute('data-mention-open'),
    ).toBeNull();
  });

  it('点历史 file 芯片走取回预览', async () => {
    const user = userEvent.setup();
    render(<MessagePreviewHarness />);
    await waitFor(() => {
      expect(document.querySelector('[data-mention-kind="file"]')).not.toBeNull();
    });
    await user.click(document.querySelector('[data-mention-kind="file"]')!);
    await waitFor(
      () => {
        expect(
          document.querySelector('[data-preview-overlay]')?.getAttribute('data-preview-id'),
        ).toBe('a1');
      },
      { timeout: 5_000 },
    );
  });
});

function MessagePreviewHarness() {
  const [target, setTarget] = useState<{
    route: string;
    parameters?: Readonly<Record<string, unknown>>;
  }>({ route: '' });
  const services = () => ({
    navigation: {
      compose: () => undefined,
      openSettings: () => undefined,
      openRoute: (route: string, parameters?: Readonly<Record<string, unknown>>) =>
        setTarget({ route, ...(parameters === undefined ? {} : { parameters }) }),
    },
    control: {
      call: async (method: string) =>
        method.endsWith('.search-all')
          ? [{ id: 'a1', name: 'notes.bin', sessionId: 's1' }]
          : { mediaType: 'text/markdown', bytes: 'aGVsbG8=' },
    },
  });
  return (
    <>
      <TranscriptPane
        transcript={userTranscript('@file{a1|notes.bin}')}
        session={undefined}
        uiServices={services}
      />
      <PluginRouteOutlet
        route={target.route}
        input={{ parameters: target.parameters }}
        services={services}
      />
    </>
  );
}
