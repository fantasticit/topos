import { randomUUID } from 'node:crypto';
import {
  removeModelChannel,
  removeModelProfileWithImpact,
  userDocKey,
  type ModelProfileDoc,
  type ModelRemovalImpact,
} from '@topos/core';
import type { ToposHost } from './host.js';
import { mutateModelDoc, readModelDoc } from './model-doc.js';
import { readModelSettings } from './model-settings.js';
import { digest, exclusive, modelError, text } from './model-management-values.js';

interface RemovalDraft {
  readonly kind: 'channel' | 'profile';
  readonly id: string;
  readonly snapshot: string;
  readonly revision: number;
  readonly expiresAt: number;
  result?: ModelRemovalImpact;
}
const drafts = new WeakMap<ToposHost, Map<string, RemovalDraft>>();

function draftsFor(host: ToposHost) {
  const entries = drafts.get(host) ?? new Map<string, RemovalDraft>();
  for (const [key, value] of entries) {
    if (value.expiresAt <= Date.now()) {
      entries.delete(key);
    }
  }
  drafts.set(host, entries);
  return entries;
}

function target(params: Record<string, unknown>): { kind: 'channel' | 'profile'; id: string } {
  if (params.kind !== 'channel' && params.kind !== 'profile') {
    return modelError('INVALID_PARAMS', '删除类型无效，请重新选择。');
  }
  return { kind: params.kind, id: text(params.id) };
}

function remove(doc: ModelProfileDoc, kind: string, id: string) {
  const exists =
    kind === 'channel'
      ? doc.channels.some((one) => one.id === id)
      : doc.profiles.some((one) => one.id === id);
  if (!exists) {
    return modelError('MODEL_NOT_FOUND', '要删除的模型配置不存在，请刷新列表。');
  }
  return kind === 'channel' ? removeModelChannel(doc, id) : removeModelProfileWithImpact(doc, id);
}

/** 只计算影响；返回随机确认凭证，秘密摘要不出宿主。 */
export async function previewModelRemoval(host: ToposHost, params: Record<string, unknown>) {
  const { kind, id } = target(params);
  const doc = await readModelDoc(host.process.docs);
  const settings = await readModelSettings(host.process.docs, host.userId);
  const { impact } = remove(doc, kind, id);
  const groups = settings.groups
    .filter((group) => group.members.some((one) => impact.profileIds.includes(one.profileId)))
    .map(({ id: groupId, name }) => ({ id: groupId, name }));
  const entries = draftsFor(host);
  if (entries.size >= 128) {
    return modelError('MODEL_IMPORT_LIMIT', '待确认操作过多，请稍后重试。');
  }
  const confirmation = randomUUID();
  const expiresAt = Date.now() + 600000;
  entries.set(confirmation, {
    kind,
    id,
    snapshot: digest(doc),
    revision: settings.revision,
    expiresAt,
  });
  return { confirmation, expiresAt, impact, groups };
}

/** 显示配置和系统配置各自持锁，复核影响后一次删除渠道、档案和凭据。 */
export async function confirmModelRemoval(host: ToposHost, params: Record<string, unknown>) {
  const { kind, id } = target(params);
  const draft = draftsFor(host).get(text(params.confirmation));
  if (draft === undefined || draft.kind !== kind || draft.id !== id) {
    return modelError('MODEL_REVISION_CONFLICT', '删除确认已失效，请重新查看影响。');
  }
  return exclusive(host.process.docs, userDocKey(host.userId, 'model-settings.json'), async () => {
    if (draft.result !== undefined) {
      return draft.result;
    }
    const settings = await readModelSettings(host.process.docs, host.userId);
    const result = await mutateModelDoc(host.process.docs, (doc) => {
      if (
        draft.expiresAt <= Date.now() ||
        settings.revision !== draft.revision ||
        digest(doc) !== draft.snapshot
      ) {
        return modelError('MODEL_REVISION_CONFLICT', '配置已变化，请重新查看删除影响。');
      }
      const removed = remove(doc, kind, id);
      return { doc: removed.doc, result: removed.impact };
    });
    draft.result = result;
    return result;
  });
}
