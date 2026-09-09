import { expect, it, vi } from 'vitest';
import type { EventStore, ProcessContext, SessionContext } from '@topos/core';
import { createExternalService } from '@/service.js';
import { createExternalManager } from '@/task-manager.js';
import type { TaskEvent } from '@/task-types.js';
import { managerFixture } from '@test/manager-fixture.js';

it('流式事件只绑定一次，完整日志与观察保留，不重复镜像provider', async () => {
  const fixture = managerFixture();
  const task = await createExternalManager(fixture.options).dispatch(
    fixture.request,
    async () => false,
  );
  const rows: TaskEvent[] = [];
  const events = {
    async append(_id: string, batch: TaskEvent[]) {
      rows.push(...batch);
    },
  } as unknown as EventStore<TaskEvent>;
  const append = vi.fn(async () => undefined);
  const observeExecution = vi.fn(async () => undefined);
  const locks = vi.spyOn(fixture.docs, 'runExclusive');
  const service = createExternalService({
    ...fixture.options,
    context: {
      home: process.cwd(),
      docs: fixture.docs,
      blobs: {},
      storage: { createEventStore: () => events },
    } as unknown as ProcessContext,
    openSession: async () => ({ log: { append } }) as unknown as SessionContext,
    emitWork: () => () => undefined,
    observeExecution,
  });
  await service.manager.options.journal.append(task, { kind: 'input', at: 1, text: 'FULL_INPUT' });
  for (let i = 0; i < 100; i++) {
    await service.manager.options.journal.append(task, {
      kind: 'provider',
      at: i + 2,
      data: { kind: 'text', text: String(i) },
    });
  }
  expect(locks).toHaveBeenCalledTimes(1);
  expect(rows).toHaveLength(101);
  expect(observeExecution).toHaveBeenCalledTimes(101);
  expect(append).toHaveBeenCalledTimes(1);
});
