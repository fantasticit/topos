import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import { createLearningControl } from '@/control.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
it('取消生成后忽略迟到模型结果，来源不进入其他会话', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-learning-'));
  homes.push(home);
  let complete!: (s: string) => void;
  const completion = new Promise<string>((resolve) => {
    complete = resolve;
  });
  const completePrompt = vi.fn(
    (_slot: string, _prompt: string, _signal?: AbortSignal) => completion,
  );
  const c = {
    home,
    userId: 'local',
    runtime: createProcessContext({ home }),
    workspace: { rootOf: async () => home },
    completePrompt,
  } as never;
  const control = createLearningControl();
  const started = (await control.handle(c, 'learning.start', {
    workspaceId: 'w',
    requestId: 'r',
    sourceText: '用户选择的资料',
  })) as { id: string };
  await control.handle(c, 'learning.discard', { workspaceId: 'w', id: started.id });
  const signal = completePrompt.mock.calls[0]?.[2] as AbortSignal | undefined;
  expect(signal?.aborted).toBe(true);
  complete(JSON.stringify({ name: 'local-note', files: [{ path: 'SKILL.md', body: '正文' }] }));
  await expect(
    control.handle(c, 'learning.read', { workspaceId: 'w', id: started.id }),
  ).resolves.toMatchObject({ value: { state: 'cancelled', files: [] } });
  expect(completePrompt).toHaveBeenCalledTimes(1);
});
