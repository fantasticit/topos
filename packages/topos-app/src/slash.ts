export interface SlashCommand {
  readonly name: string;
  readonly summary: string;
}

/** 与 CLI 语义对照，不 import CLI。 */
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  { name: 'help', summary: '列出命令' },
  { name: 'new', summary: '新会话' },
  { name: 'clear', summary: '清屏' },
  { name: 'model', summary: '模型档案' },
  { name: 'workspace', summary: '工作区' },
];

export type SlashInput =
  | { readonly kind: 'command'; readonly name: string; readonly args: string }
  | { readonly kind: 'listing' }
  | { readonly kind: 'unregistered'; readonly name: string; readonly text: string }
  | { readonly kind: 'plain'; readonly text: string };

export function resolveSlash(
  line: string,
  commands: readonly SlashCommand[] = SLASH_COMMANDS,
): SlashInput {
  const text = line.trim();
  if (!text.startsWith('/')) {
    return { kind: 'plain', text };
  }
  if (text === '/') {
    return { kind: 'listing' };
  }
  const separator = text.search(/\s/u);
  const name = (separator === -1 ? text : text.slice(0, separator)).slice(1);
  const args = separator === -1 ? '' : text.slice(separator + 1);
  const found = commands.some((command) => command.name === name);
  if (found) {
    return { kind: 'command', name, args };
  }
  return { kind: 'unregistered', name, text };
}

export function skillCapsuleOf(
  text: string,
  commands: readonly SlashCommand[] = SLASH_COMMANDS,
): { readonly skillId: string; readonly rest: string } | undefined {
  const slash = resolveSlash(text, commands);
  if (slash.kind !== 'unregistered') {
    return undefined;
  }
  return {
    skillId: slash.name,
    rest: slash.text.slice(`/${slash.name}`.length).trim(),
  };
}

export interface ComposerPayload {
  readonly workspaceId: string;
  readonly sandboxMode: 'read-only' | 'workspace-write';
  readonly text: string;
}

export const SANDBOX_CHOICES = ['read-only', 'workspace-write'] as const;

export function buildPayload(state: ComposerPayload): ComposerPayload {
  if (state.sandboxMode === 'read-only' || state.sandboxMode === 'workspace-write') {
    return state;
  }
  return { ...state, sandboxMode: 'read-only' };
}
