/**
 * 输入区对「整会话执行引擎」的判据（P1-c）。只认会话事实与选择身份，不认识任何一个插件。
 *
 * - 选择：内存里的任务选择优先；没有记忆而会话有引擎绑定（`engineBinding`）时，打开会话即恢复
 *   成那一行，不回落全局默认模型。
 * - 收起：有收件人，或「有归属、但这条会话不是模型优先绑定」时，主模型那几样控件不摆；
 *   模型优先绑定的会话保留模型与权限控件。
 * - 另开会话：选引擎按轮执行、不写归属，无归属的会话怎么换都留在原会话。归属一经写定不转让：
 *   旧的整会话持有引擎会话换到别的模型、或已归别的插件的会话选引擎行，才另开一条并带过输入。
 */
import {
  SESSION_ENGINE_PERMISSIONS,
  type PluginSessionEngineBinding,
  type SessionEnginePermission,
} from '@topos/plugin-contract';
import {
  sameEngineChoice,
  type EngineModelSelection,
  type ModelSelection,
} from '@topos/ui/features/models/model/model-selection.js';
import type { ComposerEngineModel } from '@topos/ui/platform/host/contracts/session-engine-listings.js';
import type { ComposerEngineFact } from './composer-address.js';

export function engineSelectionOfBinding(
  binding: PluginSessionEngineBinding | undefined,
): EngineModelSelection | undefined {
  return binding === undefined
    ? undefined
    : { kind: 'engine', owner: binding.owner, engineId: binding.engineId, ref: binding.ref };
}

function sameEngine(
  selection: ModelSelection | undefined,
  binding: Pick<PluginSessionEngineBinding, 'owner' | 'engineId'>,
): selection is EngineModelSelection {
  return (
    selection?.kind === 'engine' &&
    selection.owner === binding.owner &&
    selection.engineId === binding.engineId
  );
}

/**
 * 内存里的任务选择优先：按轮执行时用户在引擎轮之后换回主模型，绑定（最近一轮的引擎）不得盖掉它。
 * 没有记忆时（刚打开会话）才按绑定恢复成那一行，不回落全局默认模型。
 */
export function effectiveModelSelection(
  remembered: ModelSelection | undefined,
  binding: PluginSessionEngineBinding | undefined,
): ModelSelection | undefined {
  return remembered ?? engineSelectionOfBinding(binding);
}

/**
 * 输入区的引擎事实：选择身份，加上这一行实际可用的权限档（来自引擎行）与会话绑定记下的
 * 上一次权限档（只在选择仍是绑定的那个引擎时带）。行还没列出来时不带档位，由宿主校验。
 */
export function composerEngineOf(
  selection: ModelSelection | undefined,
  rows?: readonly ComposerEngineModel[],
  binding?: PluginSessionEngineBinding,
): ComposerEngineFact | undefined {
  if (selection?.kind !== 'engine') {
    return undefined;
  }
  const row = rows?.find((one) => sameEngineChoice(one, selection));
  const levels = row?.permissionLevels.filter((one): one is SessionEnginePermission =>
    (SESSION_ENGINE_PERMISSIONS as readonly string[]).includes(one),
  );
  const permission =
    binding !== undefined && sameEngine(selection, binding) ? binding.permission : undefined;
  const declared = levels?.find((one) => one === row?.defaultPermission);
  return {
    owner: selection.owner,
    engineId: selection.engineId,
    ref: selection.ref,
    ...(levels === undefined ? {} : { permissionLevels: levels }),
    ...(permission === undefined ? {} : { permission }),
    ...(declared === undefined ? {} : { defaultPermission: declared }),
    ...(row?.thinkingLevels === undefined ? {} : { thinkingLevels: row.thinkingLevels }),
  };
}

/** 有归属而不是模型优先绑定（召唤 / 同伴固定执行）的会话收起主模型那几样控件。 */
export function nativeControlsCollapsed(input: {
  readonly holder?: string | undefined;
  readonly engineHeld?: boolean | undefined;
}): boolean {
  return input.holder !== undefined && input.engineHeld !== true;
}

/**
 * 输入框的两项判据一处算：`addressed`（这一句交给插件，不要求主模型）与 `collapsed`
 * （主模型那几样控件收不收起）。
 */
export function composerRouting(address: {
  readonly holder?: string | undefined;
  readonly engine?: ComposerEngineFact | undefined;
  readonly engineHeld?: boolean | undefined;
}) {
  return {
    addressed: address.holder !== undefined || address.engine !== undefined,
    collapsed: nativeControlsCollapsed(address),
  };
}

/**
 * 选引擎按轮执行，不改会话归属，所以没有归属的会话（含已有对话的）怎么换都留在原会话。
 * 只有归属已写定的会话才另开：旧的整会话持有引擎会话换出这个引擎，或已归别的插件的会话选引擎行。
 */
export function selectionStartsNewSession(
  next: ModelSelection,
  context: {
    readonly sessionId: string | null;
    readonly binding?: PluginSessionEngineBinding | undefined;
    /** 会话归属插件（`session.holder`）。 */
    readonly holder?: string | undefined;
  },
): boolean {
  if (context.sessionId === null || context.holder === undefined) {
    return false;
  }
  if (context.binding !== undefined && context.binding.owner === context.holder) {
    return !sameEngine(next, context.binding);
  }
  return next.kind === 'engine' && context.holder !== next.owner;
}
