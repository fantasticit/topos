/**
 * **这一句交给谁**（design §23.15 v2 修订·偏差 2）：草稿开头的收件人（来自哪个插件的 `@` 来源）
 * 与这条会话的归属插件，加上各插件写下的那一份提交附注。输入框扩展据它决定出不出现、读草稿、
 * 写附注；**一律按调用方插件取它自己的那一份**，别的插件的收件人与附注读不到、写不了。
 */
import { createContext, useContext } from 'react';
import type { ComposerInputTicket, SessionEnginePermission } from '@topos/plugin-contract';

export interface ComposerInputPort {
  captureInput(): ComposerInputTicket | null;
  applyInput(ticket: ComposerInputTicket, text: string): boolean;
}

export interface ComposerRecipientFact {
  readonly id: string;
  readonly label: string;
  /** 收件人所属插件：按 `@` 候选来源归属，认不出（或两家撞同一标识）即缺席。 */
  readonly owner?: string | undefined;
}

export interface ComposerAddress {
  bindInput?: ((port: ComposerInputPort) => () => void) | undefined;
  input?: ComposerInputPort | undefined;
  readonly recipient?: ComposerRecipientFact | undefined;
  /** 这条会话的归属插件标识（`session.holder`）。 */
  readonly holder?: string | undefined;
  annotate(owner: string, value: Readonly<Record<string, unknown>> | null): void;
  /** 输入框的模型菜单挂出来时登记「打开菜单」；返回撤销函数。 */
  bindModelMenu?: ((open: () => void) => () => void) | undefined;
  /** 打开输入框自带的模型菜单；此刻没有挂出来即 `false`。 */
  openModelMenu?: (() => boolean) | undefined;
  /** 此刻有没有可打开的模型菜单。 */
  modelMenuAvailable?: (() => boolean) | undefined;
  /** 这一句选中的整会话执行引擎（模型菜单里某插件贡献的引擎行）；`ref` 是该插件自有的不透明串。 */
  readonly engine?: ComposerEngineFact | undefined;
  /** 这条会话由归属插件以模型优先方式持有（会话展示带 `engineBinding` 且归它）。 */
  readonly engineHeld?: boolean | undefined;
}

export interface ComposerEngineFact {
  readonly owner: string;
  readonly engineId: string;
  readonly ref: string;
  /** 这一行实际可用的权限档（引擎行声明）；缺省即未知，权限菜单不替它猜，交给宿主校验。 */
  readonly permissionLevels?: readonly SessionEnginePermission[] | undefined;
  /** 会话绑定里记下的上一次权限档（`engineBinding.permission`）；权限菜单以它为起点。 */
  readonly permission?: SessionEnginePermission | undefined;
}

const NOBODY: ComposerAddress = { annotate: () => undefined };

export const ComposerAddressContext = createContext<ComposerAddress>(NOBODY);

export function useComposerAddress(): ComposerAddress {
  return useContext(ComposerAddressContext);
}

type AddressFacts = Pick<ComposerAddress, 'recipient' | 'holder' | 'engine'>;

/**
 * 这一句交给的插件：有收件人时只看收件人的归属（认不出即谁都不是）；没有收件人时先看选中的
 * 引擎行所属插件，再看会话归属。
 */
export function addressedOwnerOf(address: AddressFacts) {
  return address.recipient === undefined
    ? (address.engine?.owner ?? address.holder)
    : address.recipient.owner;
}

/** `composer.draft` 的答复：只对调用方说它自己的那一份。 */
export function draftAnswerOf(address: ComposerAddress, owner: string) {
  const recipient = address.recipient?.owner === owner ? address.recipient : undefined;
  const engine = address.engine?.owner === owner ? address.engine : undefined;
  return {
    addressed: addressedOwnerOf(address) === owner,
    recipient: recipient === undefined ? null : { id: recipient.id, label: recipient.label },
    modelMenu: address.modelMenuAvailable?.() === true,
    engine: engine === undefined ? null : { engineId: engine.engineId, ref: engine.ref },
  };
}

/** 一块输入框扩展此刻该不该出现。 */
export function addonVisible(
  surface: { readonly pluginId: string; readonly composerVisibility?: string | undefined },
  address: AddressFacts,
): boolean {
  // `held` 只看会话归属：例如固定执行的会话里那一行身份与目录。
  if (surface.composerVisibility === 'held') {
    return address.holder === surface.pluginId;
  }
  return (
    surface.composerVisibility !== 'addressed' || addressedOwnerOf(address) === surface.pluginId
  );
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
