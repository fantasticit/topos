export interface SlashCommand {
  readonly name: string;
  readonly summary: string;
}

/** 桌面端没有注册斜杠命令。`/` 只用来挑技能和专家。 */
export const SLASH_COMMANDS: readonly SlashCommand[] = [];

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
  readonly sandboxMode: SandboxChoice;
  readonly text: string;
  /**
   * 这一次用哪个模型档案。**缺省表示用全局默认**。
   *
   * 跟着提交走而不是改全局：输入框旁边那个下拉挑的是"这一段对话用它"，
   * 改全局会让用户开着的另一个会话在下一轮悄悄换掉模型。
   */
  readonly modelProfileId?: string | undefined;
}

/**
 * 输入框那个盾牌菜单摆得出来的档位。**与宿主 `SANDBOX_OPTIONS` 同一套词。**
 *
 * `danger-full-access` 此前不在这里，于是运行时早就认得的那一档在桌面端**一次都
 * 选不到**——菜单里没有、类型里没有、连 `buildPayload` 都会把它打回只读。
 *
 * 它进了词汇表不代表它变普通了：它**不是缺省**（`initialState` 仍是
 * `workspace-write`），菜单里选中要再点一次确认（见 `ComposerPermission`），
 * 而且每一次运行宿主都会在帧流里留一条告警（`RUN_UNCONFINED`）。
 */
export const SANDBOX_CHOICES = ['read-only', 'workspace-write', 'danger-full-access'] as const;
export type SandboxChoice = (typeof SANDBOX_CHOICES)[number];

/**
 * 发出去之前最后过一道。
 *
 * **认不出来的档位夹回 `read-only`**——夹的是垃圾输入（状态被别处写坏、旧版本
 * 存下来的串），不是某一档。判据直接拿 `SANDBOX_CHOICES`，不再手写一串等号：
 * 手写的那一版正是漏掉新档位的地方。
 */
export function buildPayload(state: ComposerPayload): ComposerPayload {
  if ((SANDBOX_CHOICES as readonly string[]).includes(state.sandboxMode)) {
    return state;
  }
  return { ...state, sandboxMode: 'read-only' };
}

/**
 * 选中的模型档案。**没选就不带这一项**——那表示"用全局默认"。
 *
 * 带一个空串会被宿主当成点名了一个不存在的档案而报错，所以空串也算没选。
 */
export function modelChoice(id: string | null | undefined): { modelProfileId?: string } {
  return id === null || id === undefined || id === '' ? {} : { modelProfileId: id };
}
