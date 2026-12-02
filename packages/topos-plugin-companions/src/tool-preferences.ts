import type { CompanionContext } from './types.js';
import { fail } from './validation.js';

/** 未设置与恢复全局均不需要目录；保存时不允许新增全局不可用工具。 */
export async function validateToolPreference(
  env: CompanionContext,
  value: unknown,
  previous: readonly string[] = [],
): Promise<void> {
  if (value == null) {
    return;
  }
  const available = await env.context.agent?.listTools?.(env.workspaceId);
  if (
    !Array.isArray(value) ||
    !value.every(
      (tool) =>
        typeof tool === 'string' &&
        (previous.includes(tool) ||
          available?.some((one) => one.available && (one.toolNames ?? [one.id]).includes(tool))),
    )
  ) {
    fail('CAPABILITY_UNAVAILABLE', '所选能力当前不可用，请重新读取后重试。');
  }
}
