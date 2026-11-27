import type { ToposHost } from './host.js';
import { readLocalePreferences } from './locale-preferences.js';
type ErrorKind = 'conflict' | 'unavailable' | 'invalid' | 'generic';
interface ErrorDescription {
  title: string;
  reason: string;
  nextAction: string;
}
const descriptions: Record<'zh-CN' | 'en', Record<ErrorKind, ErrorDescription>> = {
  'zh-CN': {
    conflict: {
      title: '内容已变化，本次操作未完成',
      reason: '其他操作已更新当前数据，原确认范围不再有效。',
      nextAction: '请刷新当前内容，核对后重新确认。',
    },
    unavailable: {
      title: '当前能力不可用',
      reason: '所需连接、配置或能力尚未就绪。',
      nextAction: '请核对当前任务和连接配置，然后重试。',
    },
    invalid: {
      title: '无法接受当前输入',
      reason: '输入内容或作用范围不符合当前操作要求。',
      nextAction: '请核对输入和所选任务，然后重试。',
    },
    generic: {
      title: '本次操作未完成',
      reason: '当前无法确认操作结果。',
      nextAction: '请保留当前输入，重新读取操作状态后再决定是否重试。',
    },
  },
  en: {
    conflict: {
      title: 'The content has changed',
      reason:
        'Another operation updated the data, so the previous confirmation is no longer valid.',
      nextAction: 'Refresh the content, review the changes, and confirm again.',
    },
    unavailable: {
      title: 'This capability is unavailable',
      reason: 'The required connection, configuration, or capability is not ready.',
      nextAction: 'Check the selected task and connection settings, then try again.',
    },
    invalid: {
      title: 'The input cannot be accepted',
      reason: 'The input or selected scope does not meet this operation’s requirements.',
      nextAction: 'Review the input and selected task, then try again.',
    },
    generic: {
      title: 'The operation could not be completed',
      reason: 'The result cannot currently be confirmed.',
      nextAction: 'Keep the current input and check the operation status before retrying.',
    },
  },
};
function kindOf(code: string): ErrorKind {
  if (
    [
      'HISTORY_CONFLICT',
      'HISTORY_REQUEST_CONFLICT',
      'TITLE_CONFLICT',
      'PREFERENCE_CONFLICT',
      'TAG_CONFLICT',
      'TAG_NAME_CONFLICT',
      'SEARCH_STALE',
    ].includes(code)
  ) {
    return 'conflict';
  }
  if (
    [
      'AUXILIARY_UNBOUND',
      'AUXILIARY_UNAVAILABLE',
      'FILE_RESTORE_UNAVAILABLE',
      'RECOVERY_REVIEW_REQUIRED',
      'HISTORY_BUSY',
      'HISTORY_COMPACTED',
    ].includes(code)
  ) {
    return 'unavailable';
  }
  if (
    [
      'INVALID_PARAMS',
      'INVALID_LOCALE',
      'INVALID_TAG',
      'INVALID_VIEW',
      'HISTORY_ANCHOR',
      'HISTORY_SCOPE',
    ].includes(code)
  ) {
    return 'invalid';
  }
  return 'generic';
}
/** 未知代码回退到安全说明；不回显原异常、私有路径或缺失翻译键。 */
export async function describeLocaleError(host: ToposHost, code: string) {
  const { effectiveLocale } = await readLocalePreferences(host);
  return { code, locale: effectiveLocale, ...descriptions[effectiveLocale][kindOf(code)] };
}
