import type { ExternalManager } from './task-manager.js';
import { requiredText } from './config.js';
import { settleInstruction } from './task-work.js';
import type { TaskInstruction } from './task-types.js';

export type ExternalQueueAction =
  'remove' | 'update' | 'reorder' | 'edit.start' | 'edit.cancel' | 'promote';
export async function changeExternalQueue(
  manager: ExternalManager,
  id: string,
  owner: string,
  action: ExternalQueueAction,
  input: { id?: string; ids?: readonly string[]; text?: string; sourceText?: string },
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
    if (action === 'promote' && manager.editing.get(id) === instruction?.id) {
      result = { ok: false, reason: 'item-editing' };
      return latest;
    }
    if (action === 'edit.cancel') {
      if (manager.editing.get(id) === instruction!.id) {
        manager.editing.delete(id);
      }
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
    const queue = queueForAction(latest.queue, action, input);
    if (action === 'remove') {
      await settleInstruction(
        await manager.options.work(latest),
        latest,
        instruction!,
        'cancelled',
        undefined,
        instruction!.workItem,
      );
    }
    const saved = await manager.repository.save(
      { ...latest, queue, revision: latest.revision + 1, updatedAt: Date.now() },
      { kind: 'state', at: Date.now(), data: { action, queue } },
    );
    if (
      (action === 'remove' || action === 'update') &&
      manager.editing.get(id) === instruction!.id
    ) {
      manager.editing.delete(id);
    }
    return saved;
  });
  if (result.ok && action === 'promote') {
    await manager.promote(id, owner);
    result = { ok: true, aborted: true };
  } else if (result.ok && action !== 'edit.start') {
    await manager.next(task);
  }
  return result;
}

function queueForAction(
  queue: readonly TaskInstruction[],
  action: ExternalQueueAction,
  input: { id?: string; ids?: readonly string[]; text?: string; sourceText?: string },
): readonly TaskInstruction[] {
  if (action === 'remove') {
    return queue.filter((item) => item.id !== input.id);
  }
  if (action === 'update') {
    return queue.map((item) => (item.id === input.id ? updatedInstruction(item, input) : item));
  }
  const ids = action === 'promote' ? [input.id!] : (input.ids ?? []);
  const byId = new Map(queue.map((item) => [item.id, item]));
  const selected = ids.flatMap((key) => {
    const item = byId.get(key);
    byId.delete(key);
    return item === undefined ? [] : [item];
  });
  return [...selected, ...byId.values()];
}

function updatedInstruction(
  item: TaskInstruction,
  input: { text?: string; sourceText?: string },
): TaskInstruction {
  const rest = { ...item };
  delete rest.sourceText;
  // 转录只记录了编辑前的内容，失败后不能把旧内容恢复到输入框。
  delete rest.inputId;
  return {
    ...rest,
    text: requiredText(input.text, '追加指令'),
    ...(input.sourceText === undefined
      ? {}
      : { sourceText: requiredText(input.sourceText, '追加指令') }),
  };
}
