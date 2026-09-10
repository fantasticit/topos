import type { ReactElement } from 'react';
import { expect, it } from 'vitest';
import { mountReplUi } from '@/commands/repl-tui.js';

it('终端执行中提交会调用宿主追加端口，中断仍沿原通道发送', async () => {
  let view: ReactElement | undefined;
  const queued: string[] = [];
  const ui = mountReplUi({
    productName: 'Topos',
    version: 'test',
    ascii: true,
    settings: { scope: 'cache-included', window: undefined },
    facts: () => ({
      sessionId: 'session',
      workspaceId: 'workspace',
      modelName: 'Codex',
      branch: undefined,
      cwd: undefined,
    }),
    onBusySubmit: async (text) => {
      queued.push(text);
    },
    render: (node) => {
      view = node;
      return {
        rerender(next) {
          view = next;
        },
        unmount() {},
      };
    },
  });
  let aborted = 0;
  ui.interrupt.subscribe(() => {
    aborted++;
  });
  try {
    ui.onTurnStart('first');
    const controls = view!.props as { onSubmit(text: string): void; onInterrupt(): void };
    controls.onSubmit('follow-up');
    await expect.poll(() => queued).toEqual(['follow-up']);
    controls.onInterrupt();
    expect(aborted).toBe(1);
  } finally {
    ui.unmount();
  }
});
