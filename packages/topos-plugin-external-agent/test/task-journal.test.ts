import { expect, it } from 'vitest';
import type { BlobStore, EventStore } from '@topos/core';
import { createTaskJournal } from '@/task-journal.js';
import type { ExternalTask, TaskEvent } from '@/task-types.js';

it('大输出只在事件中保存 Blob 引用，查询还原完整内容并保留提交标识', async () => {
  const saved: TaskEvent[] = [];
  const blobs = new Map<string, Uint8Array>();
  const events = {
    async append(_id: string, values: TaskEvent[]) {
      saved.push(...values);
    },
    async *read() {
      for (const [index, value] of saved.entries()) {
        yield { seq: index + 1, value };
      }
    },
  } as unknown as EventStore<TaskEvent>;
  const blobStore = {
    async put(bytes: Uint8Array) {
      const locator = String(blobs.size);
      blobs.set(locator, bytes);
      return { locator, bytes: bytes.length };
    },
    async get(locator: string) {
      return blobs.get(locator)!;
    },
  } as unknown as BlobStore;
  const mirrored: TaskEvent[] = [];
  const journal = createTaskJournal(events, blobStore, async (_task, _stored, original) => {
    mirrored.push(original);
  });
  const task = { id: 'task' } as ExternalTask;
  const original: TaskEvent = {
    kind: 'submitted',
    at: 1,
    inputId: 'original-input',
    instructionId: 'instruction',
    text: '完整输入'.repeat(20000),
  };
  await journal.append(task, original);
  expect(saved[0]?.storageFormat).toBe('json-event');
  expect(saved[0]?.text).toBeUndefined();
  expect((await journal.read(task))[0]?.event).toEqual(original);
  expect(mirrored).toEqual([original]);
});
