import type { ExternalManager } from './task-manager.js';
import { requiredText } from './config.js';
import { settleInstruction } from './task-work.js';

export type ExternalQueueAction =
  'remove' | 'update' | 'reorder' | 'edit.start' | 'edit.cancel' | 'promote';
export async function changeExternalQueue(
  manager: ExternalManager,
  id: string,
  owner: string,
  action: ExternalQueueAction,
  input: { id?: string; ids?: readonly string[]; text?: string },
) {
  await manager.repository.get(id, owner);
  let result: { ok: boolean; reason?: string; aborted?: boolean } = { ok: true };
  const task = await manager.repository.mutate(id, async (latest) => {
    manager.assertOwner(latest);
    if (latest.status === 'awaiting-authorization') {
      result = { ok: false, reason: 'preapproved' };
      return latest;
    }
    const instruction = latest.queue.find((item) => item.id === input.id);
    if (action !== 'reorder' && instruction === undefined) {
      result = {
        ok: false,
        reason: latest.current?.id === input.id ? 'already-dispatched' : 'not-found',
      };
      return latest;
    }
    if (action === 'edit.start') {
      const editing = manager.editing.get(id);
      if (editing !== undefined && editing !== input.id) {
        result = { ok: false, reason: 'another-item-editing' };
      } else {
        manager.editing.set(id, input.id!);
      }
      return latest;
    }
    manager.editing.delete(id);
    if (action === 'edit.cancel') {
      return latest;
    }
    if (
      action === 'update' &&
      latest.providerSessionId === undefined &&
      latest.current === undefined
    ) {
      result = { ok: false, reason: 'preapproved' };
      return latest;
    }
    let queue = [...latest.queue];
    if (action === 'remove') {
      queue = queue.filter((item) => item.id !== input.id);
    }
    if (action === 'update') {
      queue = queue.map((item) =>
        item.id === input.id ? { ...item, text: requiredText(input.text, '追加指令') } : item,
      );
    }
    if (action === 'reorder' || action === 'promote') {
      const ids = action === 'promote' ? [input.id!] : (input.ids ?? []);
      const byId = new Map(queue.map((item) => [item.id, item]));
      const selected = ids.flatMap((key) => {
        const item = byId.get(key);
        byId.delete(key);
        return item === undefined ? [] : [item];
      });
      queue = [...selected, ...byId.values()];
    }
    if (action === 'remove') {
      await settleInstruction(await manager.options.work(latest), instruction!, 'cancelled');
    }
    return manager.repository.save(
      { ...latest, queue, revision: latest.revision + 1, updatedAt: Date.now() },
      { kind: 'state', at: Date.now(), data: { action, queue } },
    );
  });
  if (result.ok && action === 'promote') {
    await manager.promote(id, owner);
    result = { ok: true, aborted: true };
  } else if (result.ok && action !== 'edit.start') {
    await manager.next(task);
  }
  return result;
}
