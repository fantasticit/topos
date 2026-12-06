import type { GuiRow } from './transcript-types.js';

/**
 * 失败块的三段式（U01）：发生了什么 · 为什么 · 下一步。
 *
 * 判据只有 core 的失败类别与宿主给的出处，不认任何具体来源。缺出处（老端、宿主自己的失败、
 * 本机程序）时一律按「未归类」呈现：标题里要填来源名，编一个会被当成事实。
 */
export type RecoveryAction = 'retry' | 'edit-key' | 'model-settings' | 'pick-model';

export interface FailureRecovery {
  readonly kind:
    'auth' | 'quota' | 'rate-limit' | 'network' | 'not-found' | 'group-exhausted' | 'other';
  readonly title: string;
  readonly why: string;
  /** 第一个是主按钮。 */
  readonly actions: readonly RecoveryAction[];
  readonly sourceKey?: string | undefined;
  /** 外部原文的出处标签（T014）；缺出处时不标。 */
  readonly rawLabel?: string | undefined;
  readonly tried?: readonly { readonly sourceTitle: string; readonly reason: string }[] | undefined;
}

const OTHER_WHY = '可以重试本轮；如反复出现，请在「设置 → 诊断」中查看详情。';

function other(): FailureRecovery {
  return { kind: 'other', title: '本轮执行出错', why: OTHER_WHY, actions: ['retry'] };
}

function classified(
  category: string | undefined,
  source: string,
  model: string | undefined,
  attempts: number | undefined,
): Omit<FailureRecovery, 'sourceKey' | 'rawLabel'> | undefined {
  switch (category) {
    case 'auth':
      return {
        kind: 'auth',
        title: `${source} 拒绝了请求：API 密钥无效`,
        why: '密钥可能已过期、被撤销或填写有误。',
        actions: ['edit-key', 'pick-model'],
      };
    case 'quota-exhausted':
      return {
        kind: 'quota',
        title: `${source} 的账户额度已用尽`,
        why: '服务商返回余额不足，自动重试不会成功。请在服务商控制台充值，或选择其他模型。',
        actions: ['pick-model', 'model-settings'],
      };
    case 'rate-limit':
      return {
        kind: 'rate-limit',
        title: `${source} 限制了请求频率，已自动重试 ${String(Math.max((attempts ?? 1) - 1, 0))} 次仍未成功`,
        why: '可稍后重试，或选择其他模型。',
        actions: ['retry', 'pick-model'],
      };
    case 'network':
      return {
        kind: 'network',
        title: `无法连接到 ${source}`,
        why: '请求超时或连接被中断。请检查网络与代理设置后重试。',
        actions: ['retry', 'model-settings'],
      };
    case 'not-found':
      return model === undefined
        ? undefined
        : {
            kind: 'not-found',
            title: `${source} 上找不到模型 ${model}`,
            why: '该模型可能已下线或更名。请选择其他模型，或在模型设置中重新读取模型。',
            actions: ['pick-model', 'model-settings'],
          };
    default:
      return undefined;
  }
}

export function failureRecoveryOf(row: GuiRow): FailureRecovery {
  const origin = row.failure?.origin;
  if (origin === undefined) {
    return other();
  }
  const located = { sourceKey: origin.sourceKey, rawLabel: `${origin.sourceTitle} 返回：` };
  if (origin.group !== undefined && origin.group.tried.length > 0) {
    return {
      kind: 'group-exhausted',
      title: `模型组「${origin.group.title}」中的来源均请求失败`,
      why: `依次尝试了 ${String(origin.group.tried.length)} 个来源，各自的原因如下。`,
      actions: ['retry', 'pick-model'],
      tried: origin.group.tried,
      ...located,
    };
  }
  const known = classified(
    row.failure?.category,
    origin.sourceTitle,
    origin.model,
    row.failure?.attempts,
  );
  return { ...(known ?? other()), ...located };
}
