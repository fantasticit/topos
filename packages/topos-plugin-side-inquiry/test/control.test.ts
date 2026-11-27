import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { createProcessContext } from '@topos/core';
import { createInquiryControl } from '@/control.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
it('追问取消只作用于派生会话，回流仅返回草稿', async () => {
  const home = await mkdtemp(path.join(tmpdir(), 'topos-inquiry-'));
  homes.push(home);
  const cancel = vi.fn();
  const submit = vi.fn(async () => undefined);
  const context = {
    home,
    runtime: createProcessContext({ home }),
    userId: 'local',
    sessions: { exists: async () => true },
    models: { require: async () => undefined },
    agent: {
      createSession: async () => undefined,
      submit,
      cancel,
      readInputOutcome: async () => ({
        seen: true,
        settled: true,
        text: '已核对结果',
        attachments: [],
        status: 'succeeded',
      }),
    },
  } as never;
  const control = createInquiryControl();
  const opened = (await control.handle(context, 'inquiry.create', {
    workspaceId: 'w',
    parentSessionId: 'parent',
    sourceText: '明确选择的内容',
    question: '解释来源',
    requestId: 'r',
  })) as { id: string; sessionId: string };
  await control.handle(context, 'inquiry.cancel', { workspaceId: 'w', id: opened.id });
  expect(cancel).toHaveBeenCalledWith(opened.sessionId);
  expect(cancel).not.toHaveBeenCalledWith('parent');
  const returned = (await control.handle(context, 'inquiry.return-reference', {
    workspaceId: 'w',
    id: opened.id,
  })) as { draftOnly: boolean };
  expect(returned.draftOnly).toBe(true);
  expect(submit).toHaveBeenCalledTimes(1);
});
