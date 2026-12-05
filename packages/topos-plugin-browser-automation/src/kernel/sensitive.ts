/**
 * 敏感字段判定：密码、一次性验证码、银行卡。
 *
 * 这是启发式，有漏判与误判。先看浏览器自己的声明（输入类型、自动填充用途），再看
 * 字段的名字、标识、占位文字与标签里的常见字样。站点把密码框切成明文显示时类型会变成
 * 普通文本，所以不能只看类型。
 */
import type { FieldFacts } from './driver.js';
import type { BrowserAction, SubmitRisk, SubmitSensitivity } from './types.js';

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

/** 会提交表单的两种动作：点击，与按回车（隐式提交）。 */
export type SubmitGesture = 'click' | 'enter';

/** 字段取不到时的记号：判不出来。 */
export type Unknowable<T> = T | 'unknown';

/** 点击会提交的角色：按钮与链接。 */
const CLICK_ROLES = new Set(['button', 'link']);
/** 按回车会提交的角色：按钮、链接与文字输入类。 */
const ENTER_ROLES = new Set([...CLICK_ROLES, 'textbox', 'searchbox', 'combobox', 'spinbutton']);

/** 快照里这个角色的元素可能是提交入口（点击或按回车）。 */
export function isSubmitCandidate(role: string): boolean {
  return ENTER_ROLES.has(role);
}

/** 这次动作按哪种手势提交。在按钮上按空格与点击是同一回事。 */
export function submitGestureOf(action: BrowserAction): SubmitGesture | undefined {
  if (action.kind === 'click') {
    return 'click';
  }
  if (action.kind !== 'press') {
    return undefined;
  }
  const key = action.key.split('+').at(-1);
  if (key === 'Enter') {
    return 'enter';
  }
  return key === 'Space' || key === ' ' ? 'click' : undefined;
}

/** 这组字段里有没有会让提交变成敏感提交的（密码或银行卡）。 */
export function hasSubmitSensitiveField(fields: readonly FieldFacts[]): boolean {
  return fieldsKindOf(fields) !== undefined;
}

/** 一组字段里有密码就是密码，否则有银行卡就是银行卡；只用 `classifySensitiveField`。 */
function fieldsKindOf(fields: Unknowable<readonly FieldFacts[]>): SubmitSensitivity | undefined {
  if (fields === 'unknown') {
    return 'unknown';
  }
  const kinds = new Set(fields.map(classifySensitiveField));
  if (kinds.has('password')) {
    return 'password';
  }
  return kinds.has('card') ? 'card' : undefined;
}

/**
 * 快照里一个编号点击或按回车会不会提交含密码或银行卡字段的表单。
 *
 * - `role`：快照里这个编号的角色。点击只看按钮与链接，回车另含文字输入类。
 * - `form`：它所属表单里的字段；不在任何表单里为 `null`。
 * - `loose`：文档里不在任何表单里的字段。目标也不在表单里时看它们：无表单的页面（单页应用常见）
 *   靠脚本提交，判不出哪个按钮提交哪些字段，按钮类一律算；输入框不在表单里时回车不会隐式
 *   提交，不算。
 *
 * 不看字段是否为空：空密码框的登录表单点提交同样要问。
 */
export function submitRiskOf(
  role: string,
  form: Unknowable<readonly FieldFacts[] | null>,
  loose: Unknowable<readonly FieldFacts[]>,
): SubmitRisk {
  if (!ENTER_ROLES.has(role) || (form === null && !CLICK_ROLES.has(role))) {
    return {};
  }
  const kind = fieldsKindOf(form ?? loose);
  if (kind === undefined) {
    return {};
  }
  return CLICK_ROLES.has(role) ? { click: kind, enter: kind } : { enter: kind };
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
