import type { ListedModel, ListedModelChannel } from '@/platform/host/contracts/model-listings.js';
import type { ModelBindingRequirements } from '@/platform/host/contracts/model-listings.js';
import type { ModelPurposeOption } from './model-purpose-options.js';

export type ModelAction = (method: string, params: Record<string, unknown>) => Promise<unknown>;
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
  readonly revision: number;
  readonly sourceOrder: readonly string[];
  readonly hiddenProfileIds: readonly string[];
  readonly grouping: 'provider' | 'purpose';
  readonly groups: readonly ModelGroup[];
}
export interface AuxiliaryPurpose {
  readonly key: string;
  readonly title: string;
  readonly ownerId?: string;
  readonly availability: string;
  readonly canConfigure: boolean;
  readonly requirements: ModelBindingRequirements;
  readonly selection: { readonly kind: 'profile'; readonly profileId: string } | null;
}
export interface ModelSettingsPort {
  readonly purposeOptions?: readonly ModelPurposeOption[] | undefined;
  readonly run: ModelAction | undefined;
  readonly models: readonly ListedModel[];
  readonly channels: readonly ListedModelChannel[];
  readonly currentModelId: string | null;
}
export function objectOf(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('模型配置响应无法读取，请刷新后重试。');
  }
  return raw as Record<string, unknown>;
}
export function modelSettingsOf(raw: unknown): ModelSettings {
  const value = objectOf(raw);
  if (
    !Number.isSafeInteger(value.revision) ||
    !Array.isArray(value.groups) ||
    !Array.isArray(value.sourceOrder) ||
    !Array.isArray(value.hiddenProfileIds) ||
    !['provider', 'purpose'].includes(String(value.grouping))
  ) {
    throw new Error('模型配置响应不完整，请更新应用后重试。');
  }
  const groups = value.groups.map(groupOf);
  if (
    ![...value.sourceOrder, ...value.hiddenProfileIds].every((one) => typeof one === 'string') ||
    (value.version !== undefined && value.version !== 1)
  ) {
    throw new Error('模型显示配置格式无效，请刷新后重试。');
  }
  return {
    revision: value.revision as number,
    sourceOrder: value.sourceOrder as string[],
    hiddenProfileIds: value.hiddenProfileIds as string[],
    grouping: value.grouping as ModelSettings['grouping'],
    groups,
  };
}
function groupOf(raw: unknown): ModelGroup {
  const group = objectOf(raw);
  if (
    typeof group.id !== 'string' ||
    typeof group.name !== 'string' ||
    !Number.isSafeInteger(group.revision) ||
    !['order', 'rotate', 'weighted'].includes(String(group.strategy)) ||
    !['session', 'input'].includes(String(group.reselection)) ||
    !Array.isArray(group.members)
  ) {
    throw new Error('模型组配置格式无效，请刷新后重试。');
  }
  for (const rawMember of group.members) {
    const member = objectOf(rawMember);
    if (
      typeof member.profileId !== 'string' ||
      typeof member.enabled !== 'boolean' ||
      typeof member.weight !== 'number' ||
      !Number.isSafeInteger(member.weight) ||
      member.weight < 1 ||
      member.weight > 1000
    ) {
      throw new Error('模型组成员格式无效，请刷新后重试。');
    }
  }
  return group as unknown as ModelGroup;
}
export function errorMessage(error: unknown): string {
  const code =
    (error as { data?: { code?: unknown }; code?: unknown } | null)?.data?.code ??
    (error as { code?: unknown } | null)?.code;
  if (code === 'UNKNOWN_METHOD') {
    return '当前后台服务尚不支持此设置，请更新应用后重试。';
  }
  if (
    error instanceof DOMException &&
    ['NotReadableError', 'NotAllowedError', 'SecurityError'].includes(error.name)
  ) {
    return '无法读取所选内容，请检查本机权限后重试。';
  }
  return error instanceof Error ? error.message : '操作未完成，请重试。';
}
export function orderedChannels(channels: readonly ListedModelChannel[], order: readonly string[]) {
  return [...new Set([...order, ...channels.map((one) => one.id)])].flatMap((id) =>
    channels.filter((one) => one.id === id),
  );
}
