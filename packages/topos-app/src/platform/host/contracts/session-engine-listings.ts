/**
 * 宿主 `session.engines.list` 答复的控制面解析：只收闭合字段，错型或缺字段的行整行丢，
 * 同一（插件、引擎、引用）只留第一行。答复不是预期形状（旧宿主、出错）即没有引擎行，
 * 菜单与没装任何插件时一致。
 */
import { SESSION_ENGINE_PERMISSIONS } from '@topos/plugin-contract';
import type { ComposerEngineModel } from '@topos/ui/platform/host/contracts/session-engine-listings.js';
import type { ModelModality } from '@/platform/host/contracts/model-listings.js';

const MODALITIES: readonly ModelModality[] = ['text', 'image', 'audio', 'video'];
const LEVELS: readonly string[] = SESSION_ENGINE_PERMISSIONS;

function text(value: unknown, max = 1024): string | undefined {
  return typeof value === 'string' && value.trim() !== '' && value.length <= max
    ? value
    : undefined;
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined;
}

function capabilitiesOf(value: unknown) {
  const source = record(value);
  if (source === undefined) {
    return {};
  }
  const window = source.contextWindow;
  const modalities = Array.isArray(source.inputModalities)
    ? source.inputModalities.filter((one): one is ModelModality =>
        MODALITIES.includes(one as ModelModality),
      )
    : undefined;
  // 思考档名原样显示；只收短串，空表即不摆。
  const levels = Array.isArray(source.thinkingLevels)
    ? source.thinkingLevels.filter((one): one is string => text(one, 64) !== undefined)
    : [];
  return {
    ...(typeof window === 'number' && Number.isInteger(window) && window > 0
      ? { contextWindow: window }
      : {}),
    ...(modalities === undefined ? {} : { inputModalities: modalities }),
    ...(typeof source.thinking === 'boolean' ? { thinking: source.thinking } : {}),
    ...(levels.length === 0 ? {} : { thinkingLevels: [...new Set(levels)] }),
  };
}

function rowOf(value: unknown): ComposerEngineModel | undefined {
  const source = record(value);
  if (source === undefined || typeof source.ready !== 'boolean') {
    return undefined;
  }
  const fields = {
    owner: text(source.owner, 256),
    engineId: text(source.engineId, 256),
    ref: text(source.ref),
    displayName: text(source.displayName, 256),
    engineTitle: text(source.engineTitle, 160),
    sourceId: text(source.sourceId, 256),
    sourceTitle: text(source.sourceTitle, 256),
  };
  const levels = Array.isArray(source.permissionLevels)
    ? source.permissionLevels.filter(
        (one): one is string => typeof one === 'string' && LEVELS.includes(one),
      )
    : [];
  if (Object.values(fields).some((one) => one === undefined) || levels.length === 0) {
    return undefined;
  }
  const brandIcon = text(source.brandIcon, 256);
  const sourceKind = text(source.sourceKind, 256);
  // 新任务默认档只认该行可用档之一；不在其中即当没声明。
  const defaultPermission =
    typeof source.defaultPermission === 'string' && levels.includes(source.defaultPermission)
      ? source.defaultPermission
      : undefined;
  return {
    ...(fields as { [K in keyof typeof fields]: string }),
    ...(brandIcon === undefined ? {} : { brandIcon }),
    ...(sourceKind === undefined ? {} : { sourceKind }),
    ...capabilitiesOf(source.capabilities),
    ready: source.ready,
    permissionLevels: [...new Set(levels)],
    ...(defaultPermission === undefined ? {} : { defaultPermission }),
  };
}

export function sessionEngineModelsOf(value: unknown): readonly ComposerEngineModel[] {
  const models = record(value)?.models;
  if (!Array.isArray(models)) {
    return [];
  }
  const seen = new Set<string>();
  return models.flatMap((item) => {
    const row = rowOf(item);
    const key = row === undefined ? '' : `${row.owner}\u0000${row.engineId}\u0000${row.ref}`;
    if (row === undefined || seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [row];
  });
}
