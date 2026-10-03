import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { afterEach, expect, it } from 'vitest';

import { cancelAutomationDelivery, registerAutomationDelivery } from '@/node/delivery.js';

const opened: Array<{ process: ProcessContext; dir: string }> = [];

afterEach(async () => {
  while (opened.length > 0) {
    const entry = opened.pop();
    if (entry === undefined) {
      continue;
    }
    entry.process.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

it('消息通道交付记录按输入标识散列落盘，并能按同一标识撤销', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-delivery-'));
  const process = createProcessContext({ home: dir, homedir: dir });
  opened.push({ process, dir });
  const host = { process, userId: 'local' };
  const result = {
    sessionId: 'session-1',
    workspaceId: 'workspace-1',
    bindingId: 'binding-1',
    inputId: 'automation:session-1',
    output: '完成',
  };

  await registerAutomationDelivery(host, result);
  const keys = await process.docs.list('users/local/connectors/results');
  expect(keys).toHaveLength(1);
  expect(JSON.parse((await process.docs.read(keys[0]!)) ?? '{}')).toEqual(result);

  await cancelAutomationDelivery(host, result.inputId);
  expect(await process.docs.list('users/local/connectors/results')).toEqual([]);
});
