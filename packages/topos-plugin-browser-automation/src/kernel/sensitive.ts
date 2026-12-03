/**
 * 敏感字段判定：密码、一次性验证码、银行卡。
 *
 * 这是启发式，有漏判与误判。先看浏览器自己的声明（输入类型、自动填充用途），再看
 * 字段的名字、标识、占位文字与标签里的常见字样。站点把密码框切成明文显示时类型会变成
 * 普通文本，所以不能只看类型。
 */
import type { FieldFacts } from './driver.js';

export type SensitiveKind = 'password' | 'otp' | 'card';

const PASSWORD_AUTOCOMPLETE = new Set(['current-password', 'new-password']);
const CARD_AUTOCOMPLETE = new Set(['cc-number', 'cc-csc']);

const PASSWORD_WORDS = /passw|pwd|密码|口令/iu;
const OTP_WORDS =
  /otp|one[-_ ]?time|verif\w*[-_ ]?code|auth\w*[-_ ]?code|security[-_ ]?code|passcode|2fa|验证码|校验码|动态码/iu;
const CARD_WORDS =
  /card[-_ ]?(?:number|num|no)\b|cc[-_ ]?(?:number|num)|cvv|cvc|卡号|银行卡|安全码/iu;

export function classifySensitiveField(facts: FieldFacts): SensitiveKind | undefined {
  const tokens = facts.autocomplete.toLowerCase().split(/\s+/u);
  if (facts.type.toLowerCase() === 'password' || tokens.some((t) => PASSWORD_AUTOCOMPLETE.has(t))) {
    return 'password';
  }
  if (tokens.includes('one-time-code')) {
    return 'otp';
  }
  if (tokens.some((t) => CARD_AUTOCOMPLETE.has(t))) {
    return 'card';
  }
  const words = [facts.name, facts.id, facts.placeholder, facts.label].join(' ');
  if (PASSWORD_WORDS.test(words)) {
    return 'password';
  }
  if (OTP_WORDS.test(words)) {
    return 'otp';
  }
  if (CARD_WORDS.test(words)) {
    return 'card';
  }
  return undefined;
}

const COMMAND_MODIFIERS = new Set(['Control', 'Meta', 'Alt', 'ControlOrMeta']);

/**
 * 这次按键会不会往输入框里打进一个字符。组合键写成 `Shift+A`；带控制类修饰键的是
 * 命令不是输入。
 */
export function isPrintableKey(key: string): boolean {
  const parts = key.split('+');
  // `+` 自己作为键名时拆出来的末段是空串。
  const last = parts.at(-1) === '' ? '+' : (parts.at(-1) ?? '');
  if (parts.slice(0, -1).some((part) => COMMAND_MODIFIERS.has(part))) {
    return false;
  }
  return last === 'Space' || [...last].length === 1;
}
