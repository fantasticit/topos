import { writeDesktopConfig, type DesktopComposerSendShortcut } from './desktop-config.js';
import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { requiredString } from './json-rpc.js';

export function rememberComposerShortcut(
  host: ToposHost,
  params: Record<string, unknown>,
): { readonly composerSendShortcut: DesktopComposerSendShortcut } {
  const shortcut = requiredString(params, 'shortcut');
  if (shortcut !== 'enter' && shortcut !== 'modifier-enter') {
    throw new HostError(
      'INVALID_PARAMS',
      '无法保存发送快捷键：收到的选项不受支持。请重新选择 Enter 或 Ctrl / ⌘ + Enter。',
      { rpcCode: -32602 },
    );
  }
  writeDesktopConfig(host.process.home, { composerSendShortcut: shortcut });
  return { composerSendShortcut: shortcut };
}
