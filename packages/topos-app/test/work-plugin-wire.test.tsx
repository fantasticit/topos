import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { ServerFrame } from '@topos/core/protocol';
import { applyFrame, emptyTranscript } from '@/transcript-model.js';
import { appUiExtensions, PluginMountPoint } from '@/ui-extensions.js';

describe('工作项插件到宿主转录接线', () => {
  it('通过注册表投影并由通用mount渲染，宿主不制造task领域行', async () => {
    const state = applyFrame(emptyTranscript(), {
      v: 1,
      runId: 'r',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: {
        type: 'work.delta',
        added: [{ id: 'a', title: 'A', status: 'pending', scope: 'session', assignee: 'self' }],
      },
    } as ServerFrame);
    const row = state.rows[0]!;
    expect(row.kind).toBe('extension');
    expect(row.extensionOwner).toBe('@topos/plugin-work');
    const contribution = appUiExtensions.keyed('transcript.row', row.extensionKey!)!;
    const container = document.createElement('div');
    const root = createRoot(container);
    await act(async () => {
      root.render(<PluginMountPoint contribution={contribution} input={{ row }} />);
    });
    expect(container.querySelector('[data-task]')).not.toBeNull();
    await act(async () => {
      root.unmount();
    });
  });
});
