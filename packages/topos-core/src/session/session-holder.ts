/**
 * **会话归属事实：这条会话交给了哪个插件。**
 *
 * 插件经会话输入认领（U19）把整条会话接过去之后（例如固定执行引擎的会话），平台把认领者
 * 的插件标识作为一条事件写进会话日志。它随日志重建、不依赖进程内存：宿主重启、换一个
 * 宿主（命令行）打开同一条会话，读到的是同一份事实。
 *
 * 用途只有一个——**fail-closed**：认领者缺席（停用、撤销、不在这份目录里）时，平台拒绝
 * 再往这条会话提交输入，而不是悄悄交给主模型。事件封存为不进模型、不上屏；内容只有
 * 插件标识，平台不解释它是谁。
 */
import type { StoredRecord } from '../store/types.js';
import type { ExtensionEvent, SessionEvent } from './types.js';

export const SESSION_HOLDER_EVENT = 'topos.session.holder';

export function sessionHolderEvent(pluginId: string, at: number): ExtensionEvent {
  return {
    type: 'extension',
    extType: SESSION_HOLDER_EVENT,
    at,
    payload: { pluginId },
    modelProjection: { version: 1, kind: 'none' },
    uiPresentation: { version: 1, kind: 'none' },
  };
}

/** 日志里第一条归属事实给出的插件标识；归属一经写定不转让，后写的一律不算。 */
export function sessionHolderOf(
  records: readonly Pick<StoredRecord<SessionEvent>, 'value'>[],
): string | undefined {
  for (const { value } of records) {
    if (value.type !== 'extension' || value.extType !== SESSION_HOLDER_EVENT) {
      continue;
    }
    const pluginId = value.payload.pluginId;
    if (typeof pluginId === 'string' && pluginId.length > 0) {
      return pluginId;
    }
  }
  return undefined;
}

/**
 * 认领者缺席时给用户的那句话（三段式：发生了什么 / 为什么 / 下一步）。两个宿主共用这一份，
 * 不出现任何内部标识。
 */
export const SESSION_HOLDER_UNAVAILABLE_MESSAGE =
  '此会话由已停用的插件处理，暂时无法继续。请在「插件」页重新启用该插件后再试。';

export const SESSION_HOLDER_UNAVAILABLE_CODE = 'SESSION_HOLDER_UNAVAILABLE';
