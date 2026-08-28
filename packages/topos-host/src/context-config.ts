import { CONTEXT_CONFIG_KEY, type ContextConfig } from '@topos/plugin-context';

import { autoCompactEnabled, readDesktopConfig } from './desktop-config.js';
import type { ToposHost } from './host.js';
import type { ModelProfile } from './types.js';

/** 模型未声明窗口时用于压力提醒的保守假定值；假定值绝不驱动自动压缩。 */
export const ASSUMED_CONTEXT_WINDOW = 1_000_000;

/** 可靠窗口可驱动自动压缩；未知或无效窗口只驱动提醒。 */
export function contextConfigOf(
  host: ToposHost,
  profile: ModelProfile,
): Readonly<Record<string, ContextConfig>> {
  const declared = profile.contextWindow;
  const known = declared !== undefined && Number.isInteger(declared) && declared > 0;
  return {
    [CONTEXT_CONFIG_KEY]: {
      limitTokens: known ? (declared as number) : ASSUMED_CONTEXT_WINDOW,
      limitSource: known ? 'configured' : 'assumed',
      mode: known && autoCompactEnabled(readDesktopConfig(host.process.home)) ? 'auto' : 'notify',
      lifecycleId: host.lifecycleId,
    },
  };
}
