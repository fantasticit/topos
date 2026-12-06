/**
 * **这一句交给谁**（design §23.15 v2 修订·偏差 2）：选中的引擎行所属插件与这条会话的归属插件，
 * 加上各插件写下的那一份提交附注。输入框扩展据它决定出不出现、读草稿、写附注、请求暂停发送；
 * **一律按调用方插件取它自己的那一份**，别的插件的附注读不到、写不了。
 */
import { createContext, useContext } from 'react';
import type {
  ComposerInputSubmission,
  ComposerInputTicket,
  SessionEnginePermission,
} from '@topos/plugin-contract';

export interface ComposerInputPort {
  captureInput(): ComposerInputTicket | null;
  applyInput(ticket: ComposerInputTicket, text: string): boolean;
  submitInput?(ticket: ComposerInputTicket, text: string): ComposerInputSubmission;
}

export interface ComposerAddress {
  bindInput?: ((port: ComposerInputPort) => () => void) | undefined;
  input?: ComposerInputPort | undefined;
  /** 这条会话的归属插件标识（`session.holder`）。 */
  readonly holder?: string | undefined;
  annotate(owner: string, value: Readonly<Record<string, unknown>> | null): void;
  /** 输入框的模型菜单挂出来时登记「打开菜单」；返回撤销函数。 */
  bindModelMenu?: ((open: (filter?: 'vision') => void) => () => void) | undefined;
  /** 打开输入框自带的模型菜单；此刻没有挂出来即 `false`。 */
  openModelMenu?: ((filter?: 'vision') => boolean) | undefined;
  /** 此刻有没有可打开的模型菜单。 */
  modelMenuAvailable?: (() => boolean) | undefined;
  /** 这一句选中的整会话执行引擎（模型菜单里某插件贡献的引擎行）；`ref` 是该插件自有的不透明串。 */
  readonly engine?: ComposerEngineFact | undefined;
  /** 这条会话由归属插件以模型优先方式持有（会话展示带 `engineBinding` 且归它）。 */
  readonly engineHeld?: boolean | undefined;
  /**
   * 一块输入框扩展（`token` 区分同一插件的几块）请求暂停 / 恢复发送；只有这一句交给的那个
   * 插件说的才作数（{@link sendHeldBy}）。
   */
  holdSend?: ((token: object, owner: string, held: boolean) => void) | undefined;
}

export interface ComposerEngineFact {
  readonly owner: string;
  readonly engineId: string;
  readonly ref: string;
  /** 这一行实际可用的权限档（引擎行声明）；缺省即未知，权限菜单不替它猜，交给宿主校验。 */
  readonly permissionLevels?: readonly SessionEnginePermission[] | undefined;
  /** 会话绑定里记下的上一次权限档（`engineBinding.permission`）；权限菜单以它为起点。 */
  readonly permission?: SessionEnginePermission | undefined;
  /** 引擎行声明的新任务默认档（贡献方设置里用户定的）；没有会话档时以它为起点。 */
  readonly defaultPermission?: SessionEnginePermission | undefined;
  /** 这一行引擎自报的思考档名（U12）；缺省即不摆思考档位。 */
  readonly thinkingLevels?: readonly string[] | undefined;
}

const NOBODY: ComposerAddress = { annotate: () => undefined };

export const ComposerAddressContext = createContext<ComposerAddress>(NOBODY);

export function useComposerAddress(): ComposerAddress {
  return useContext(ComposerAddressContext);
}

type AddressFacts = Pick<ComposerAddress, 'holder' | 'engine' | 'engineHeld'>;

/** 这一句交给的插件：先看选中的引擎行所属插件，再看会话归属。 */
export function addressedOwnerOf(address: AddressFacts) {
  return address.engine?.owner ?? address.holder;
}

/** `composer.draft` 的答复：只对调用方说它自己的那一份。 */
export function draftAnswerOf(address: ComposerAddress, owner: string) {
  const engine = address.engine?.owner === owner ? address.engine : undefined;
  return {
    addressed: addressedOwnerOf(address) === owner,
    modelMenu: address.modelMenuAvailable?.() === true,
    engine: engine === undefined ? null : { engineId: engine.engineId, ref: engine.ref },
  };
}

/** 一块输入框扩展此刻该不该出现。 */
export function addonVisible(
  surface: { readonly pluginId: string; readonly composerVisibility?: string | undefined },
  address: AddressFacts,
): boolean {
  // `held` 只看会话归属：召唤 / 同伴固定执行的会话里那一行身份与目录；模型优先持有的会话不画。
  if (surface.composerVisibility === 'held') {
    return address.holder === surface.pluginId && address.engineHeld !== true;
  }
  return (
    surface.composerVisibility !== 'addressed' || addressedOwnerOf(address) === surface.pluginId
  );
}

/** 此刻发送是否被暂停：请求暂停的扩展里有一块属于这一句交给的那个插件。 */
export function sendHeldBy(holds: ReadonlyMap<object, string>, address: AddressFacts): boolean {
  const owner = addressedOwnerOf(address);
  return owner !== undefined && [...holds.values()].includes(owner);
}

/** 提交时带上的附注：只带这一句交给的那个插件写下的那一份；交给谁说不清就一份都不带。 */
export function annotationsFor(
  address: AddressFacts,
  notes: ReadonlyMap<string, Readonly<Record<string, unknown>>>,
): Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined {
  const owner = addressedOwnerOf(address);
  const note = owner === undefined ? undefined : notes.get(owner);
  return owner === undefined || note === undefined ? undefined : { [owner]: note };
}
