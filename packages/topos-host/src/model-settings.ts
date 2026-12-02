import { randomUUID } from 'node:crypto';
import { userDocKey, type DocStore } from '@topos/core';
import {
  exclusive,
  integer,
  modelError,
  record,
  strings,
  text,
} from './model-management-values.js';

export interface ModelGroup {
  readonly id: string;
  readonly name: string;
  readonly revision: number;
  readonly strategy: 'order' | 'rotate' | 'weighted';
  readonly reselection: 'session' | 'input';
  readonly thinkingValue?: string;
  readonly members: readonly {
    readonly profileId: string;
    readonly enabled: boolean;
    readonly weight: number;
  }[];
}

export interface ModelSettings {
  readonly version: 1;
  readonly revision: number;
  readonly sourceOrder: readonly string[];
  readonly hiddenProfileIds: readonly string[];
  readonly grouping: 'provider' | 'purpose';
  readonly groups: readonly ModelGroup[];
  readonly titleGenerationEnabled: boolean;
}

export function modelGroupOf(raw: unknown, id: string, revision: number): ModelGroup {
  const value = record(raw);
  if (!['order', 'rotate', 'weighted'].includes(String(value.strategy))) {
    return modelError('INVALID_PARAMS', '模型组选择方式不受支持，请重新选择。');
  }
  const reselection = value.reselection ?? 'session';
  if (reselection !== 'session' && reselection !== 'input') {
    return modelError('INVALID_PARAMS', '模型组选择时机无效，请重新选择。');
  }
  if (!Array.isArray(value.members) || value.members.length > 16) {
    return modelError('INVALID_PARAMS', '模型组最多允许 16 个模型，请减少条目。');
  }
  const members = value.members.map((rawMember) => {
    const member = record(rawMember);
    if (typeof member.enabled !== 'boolean') {
      return modelError('INVALID_PARAMS', '模型组成员状态无效，请重新设置。');
    }
    return {
      profileId: text(member.profileId),
      enabled: member.enabled,
      weight: integer(member.weight ?? 1, 1, 1000),
    };
  });
  if (new Set(members.map((one) => one.profileId)).size !== members.length) {
    return modelError('INVALID_PARAMS', '模型组不能重复添加同一模型，请移除重复项。');
  }
  return {
    id,
    revision,
    name: text(value.name, 40),
    strategy: value.strategy as ModelGroup['strategy'],
    reselection,
    members,
    ...(value.thinkingValue === undefined ? {} : { thinkingValue: text(value.thinkingValue, 64) }),
  };
}

const empty = (): ModelSettings => ({
  version: 1,
  revision: 0,
  sourceOrder: [],
  hiddenProfileIds: [],
  grouping: 'provider',
  groups: [],
  titleGenerationEnabled: false,
});

export async function readModelSettings(docs: DocStore, userId: string): Promise<ModelSettings> {
  const raw = await docs.read(userDocKey(userId, 'model-settings.json'));
  if (raw === null) {
    return empty();
  }
  try {
    const value = record(JSON.parse(raw));
    if (value.version !== 1 || !Array.isArray(value.groups) || value.groups.length > 32) {
      throw new TypeError('version');
    }
    if (value.grouping !== 'provider' && value.grouping !== 'purpose') {
      throw new TypeError('grouping');
    }
    const groups = value.groups.map((one) => {
      const group = record(one);
      return modelGroupOf(group, text(group.id), integer(group.revision, 1));
    });
    if (
      new Set(groups.map((one) => one.id)).size !== groups.length ||
      new Set(groups.map((one) => one.name)).size !== groups.length ||
      (value.titleGenerationEnabled !== undefined &&
        typeof value.titleGenerationEnabled !== 'boolean')
    ) {
      throw new TypeError('groups');
    }
    return {
      version: 1,
      revision: integer(value.revision),
      sourceOrder: strings(value.sourceOrder, 4096),
      hiddenProfileIds: strings(value.hiddenProfileIds),
      grouping: value.grouping,
      groups,
      titleGenerationEnabled: value.titleGenerationEnabled === true,
    };
  } catch {
    return modelError(
      'MODEL_SETTINGS_DAMAGED',
      '模型显示配置无法读取，原文件已保留。请恢复配置后重试。',
    );
  }
}

export async function mutateModelSettings<T>(
  docs: DocStore,
  userId: string,
  expected: unknown,
  change: (current: ModelSettings) => { settings: ModelSettings; result: T },
): Promise<T> {
  const key = userDocKey(userId, 'model-settings.json');
  return exclusive(docs, key, async () => {
    const current = await readModelSettings(docs, userId);
    if (integer(expected) !== current.revision) {
      return modelError('MODEL_REVISION_CONFLICT', '模型配置已更新，请刷新后重新确认。');
    }
    const next = change(current);
    await docs.write(key, JSON.stringify({ ...next.settings, revision: current.revision + 1 }));
    return next.result;
  });
}

export async function updateModelPresentation(
  docs: DocStore,
  userId: string,
  params: Record<string, unknown>,
) {
  await mutateModelSettings(docs, userId, params.expectedRevision, (current) => {
    const grouping = params.grouping ?? current.grouping;
    if (grouping !== 'provider' && grouping !== 'purpose') {
      return modelError('INVALID_PARAMS', '模型分组方式无效，请重新选择。');
    }
    const settings: ModelSettings = {
      ...current,
      grouping,
      sourceOrder:
        params.sourceOrder === undefined ? current.sourceOrder : strings(params.sourceOrder, 4096),
      hiddenProfileIds:
        params.hiddenProfileIds === undefined
          ? current.hiddenProfileIds
          : strings(params.hiddenProfileIds),
    };
    return { settings, result: undefined };
  });
  return readModelSettings(docs, userId);
}

export async function saveModelGroup(
  docs: DocStore,
  userId: string,
  expected: unknown,
  raw: unknown,
): Promise<ModelGroup> {
  const input = record(raw);
  return mutateModelSettings(docs, userId, expected, (settings) => {
    const id = input.id === undefined ? randomUUID() : text(input.id);
    const existing = settings.groups.find((one) => one.id === id);
    if (input.id !== undefined && existing === undefined) {
      return modelError('MODEL_GROUP_MISSING', '模型组已移除，请刷新后重试。');
    }
    const group = modelGroupOf(input, id, (existing?.revision ?? 0) + 1);
    const groups = [...settings.groups.filter((one) => one.id !== id), group];
    if (groups.length > 32 || groups.some((one) => one.id !== id && one.name === group.name)) {
      return modelError('INVALID_PARAMS', '模型组数量超限或名称重复，请调整后重试。');
    }
    return { settings: { ...settings, groups }, result: group };
  });
}

export async function removeModelGroup(
  docs: DocStore,
  userId: string,
  expected: unknown,
  id: string,
) {
  return mutateModelSettings(docs, userId, expected, (settings) => ({
    settings: { ...settings, groups: settings.groups.filter((one) => one.id !== id) },
    result: { id },
  }));
}
