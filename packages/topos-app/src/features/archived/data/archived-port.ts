import type { HostBridge } from '@topos/ui/rpc.js';

import { asArchivedPage, asPurgeOutcome } from '@/features/archived/data/archived-parse.js';
import type { ArchivedPort, ArchivedTaskRef } from '@/features/archived/model/index.js';

/**
 * 归档页那四条 RPC 的接线。
 *
 * **列与清在"全部工作区"那一档不带 `workspaceId`**：宿主那边缺席即全部工作区，
 * 而带一个空串过去会被当成一个名叫空串的工作区（找不到，于是列表永远是空的）。
 *
 * `onChanged` 是**恢复之后招呼任务列表的那一声**。归档页与侧边栏是两份状态：这里恢复
 * 一条任务，宿主那边确实恢复了，而侧栏要等下一次 `session.list` 才知道。端到端实测的
 * 形态是「点了恢复，任务没回来」——用户只能重开应用。
 *
 * **只有恢复招呼，删除与清空都不招呼。** 它们动的全是已归档的会话，而任务列表本来就
 * 不列这些——重拉一次必然拿回同一份列表，白付一趟 RPC，还会在「删成功、列失败」时
 * 弹一条与用户这次动作无关的错误。列一列更不算改动。
 */
export function createArchivedPort(bridge: HostBridge, onChanged?: () => void): ArchivedPort {
  const scopeOf = (workspaceId?: string) =>
    workspaceId === undefined || workspaceId === '' ? {} : { workspaceId };
  return {
    list: async (workspaceId) =>
      asArchivedPage(await bridge.call('session.list-archived', scopeOf(workspaceId))),
    unarchive: async (ref: ArchivedTaskRef) => {
      await bridge.call('session.unarchive', { ...ref });
      onChanged?.();
    },
    remove: async (ref: ArchivedTaskRef) => {
      await bridge.call('session.delete-archived', { ...ref });
    },
    purge: async (workspaceId) =>
      asPurgeOutcome(await bridge.call('session.purge-archived', scopeOf(workspaceId))),
  };
}
