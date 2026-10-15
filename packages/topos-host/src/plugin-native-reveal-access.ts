import type { PluginNativeRevealAccess } from '@topos/plugin-node-api';

import { HostError } from './errors.js';
import { revealCommandOf, revealPath, type RevealCommand } from './reveal.js';

export function createPluginNativeRevealAccess(
  options: {
    readonly platform?: string | undefined;
    readonly run?: ((command: RevealCommand) => Promise<void>) | undefined;
  } = {},
): PluginNativeRevealAccess {
  const platform = options.platform ?? process.platform;
  const run = options.run ?? revealPath;
  return Object.freeze({
    async reveal(path: string, select: boolean): Promise<void> {
      const command = revealCommandOf(platform, path, select);
      if (command === undefined) {
        throw new HostError(
          'REVEAL_UNSUPPORTED',
          `当前平台（${platform}）没有可用的文件管理器调用方式，无法打开所在位置。` +
            '请手动前往该目录查看。',
        );
      }
      await run(command);
    },
  });
}
