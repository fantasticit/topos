import { describe, expect, it } from 'vitest';
import type { FieldFacts } from '@/kernel/driver.js';
import {
  classifySensitiveField,
  isPrintableKey,
  submitGestureOf,
  submitRiskOf,
} from '@/kernel/sensitive.js';

const field = (extra: Partial<FieldFacts>): FieldFacts => ({
  tag: 'input',
  type: 'text',
  autocomplete: '',
  name: '',
  id: '',
  placeholder: '',
  label: '',
  ...extra,
});

describe('敏感字段判定', () => {
  it('密码框：按类型、自动填充声明，以及切成明文显示后仍带密码字样的字段', () => {
    expect(classifySensitiveField(field({ type: 'password' }))).toBe('password');
    expect(classifySensitiveField(field({ autocomplete: 'section-a new-password' }))).toBe(
      'password',
    );
    expect(classifySensitiveField(field({ autocomplete: 'current-password' }))).toBe('password');
    expect(classifySensitiveField(field({ name: 'userPassword' }))).toBe('password');
    expect(classifySensitiveField(field({ label: '登录密码' }))).toBe('password');
  });

  it('一次性验证码：按自动填充声明与常见命名', () => {
    expect(classifySensitiveField(field({ autocomplete: 'one-time-code' }))).toBe('otp');
    expect(classifySensitiveField(field({ id: 'otp-input' }))).toBe('otp');
    expect(classifySensitiveField(field({ placeholder: 'Verification code' }))).toBe('otp');
    expect(classifySensitiveField(field({ label: '短信验证码' }))).toBe('otp');
  });

  it('银行卡：卡号与安全码', () => {
    expect(classifySensitiveField(field({ autocomplete: 'cc-number' }))).toBe('card');
    expect(classifySensitiveField(field({ autocomplete: 'cc-csc' }))).toBe('card');
    expect(classifySensitiveField(field({ name: 'card_number' }))).toBe('card');
    expect(classifySensitiveField(field({ id: 'cvv' }))).toBe('card');
    expect(classifySensitiveField(field({ label: '银行卡号' }))).toBe('card');
  });

  it('普通字段不误判', () => {
    expect(classifySensitiveField(field({}))).toBeUndefined();
    expect(classifySensitiveField(field({ name: 'passport', label: 'Passport number' }))).toBe(
      undefined,
    );
    expect(classifySensitiveField(field({ name: 'zip', label: 'Postal code' }))).toBeUndefined();
    expect(classifySensitiveField(field({ name: 'q', type: 'search' }))).toBeUndefined();
    expect(classifySensitiveField(field({ autocomplete: 'username' }))).toBeUndefined();
    expect(classifySensitiveField(field({ label: 'Discount card holder name' }))).toBeUndefined();
  });
});

describe('敏感提交判定', () => {
  const password = field({ type: 'password' });
  const card = field({ autocomplete: 'cc-number' });
  const otp = field({ autocomplete: 'one-time-code' });
  const plain = field({});

  it('点击与回车算提交手势，空格等同点击；输入、选择、悬停、滚动与别的键不算', () => {
    expect(submitGestureOf({ kind: 'click', ref: '1.e1' })).toBe('click');
    expect(submitGestureOf({ kind: 'press', ref: '1.e1', key: 'Space' })).toBe('click');
    expect(submitGestureOf({ kind: 'press', ref: '1.e1', key: ' ' })).toBe('click');
    expect(submitGestureOf({ kind: 'press', ref: '1.e1', key: 'Enter' })).toBe('enter');
    expect(submitGestureOf({ kind: 'press', ref: '1.e1', key: 'Control+Enter' })).toBe('enter');
    expect(submitGestureOf({ kind: 'press', ref: '1.e1', key: 'Tab' })).toBeUndefined();
    expect(submitGestureOf({ kind: 'type', ref: '1.e1', text: 'x' })).toBeUndefined();
    expect(submitGestureOf({ kind: 'select', ref: '1.e1', values: ['a'] })).toBeUndefined();
    expect(submitGestureOf({ kind: 'hover', ref: '1.e1' })).toBeUndefined();
    expect(submitGestureOf({ kind: 'scroll', ref: '1.e1' })).toBeUndefined();
  });

  it('按钮与链接：所属表单里有密码就是密码，只有银行卡就是银行卡，验证码与普通字段不算', () => {
    expect(submitRiskOf('button', [plain, password], [])).toEqual({
      click: 'password',
      enter: 'password',
    });
    expect(submitRiskOf('link', [card, plain], [])).toEqual({ click: 'card', enter: 'card' });
    expect(submitRiskOf('button', [card, password], [])).toEqual({
      click: 'password',
      enter: 'password',
    });
    expect(submitRiskOf('button', [otp, plain], [])).toEqual({});
    // 表单本身不敏感时，文档里表单外的敏感字段与它无关。
    expect(submitRiskOf('button', [plain], [password])).toEqual({});
  });

  it('输入框只在回车时算：点击输入框不提交', () => {
    expect(submitRiskOf('textbox', [plain, password], [])).toEqual({ enter: 'password' });
    expect(submitRiskOf('searchbox', [card], [])).toEqual({ enter: 'card' });
    expect(submitRiskOf('checkbox', [password], [])).toEqual({});
    expect(submitRiskOf('generic', [password], [])).toEqual({});
  });

  it('不在任何表单里：按钮类看文档里表单外的字段；输入框回车不隐式提交', () => {
    expect(submitRiskOf('button', null, [plain, password])).toEqual({
      click: 'password',
      enter: 'password',
    });
    expect(submitRiskOf('textbox', null, [card])).toEqual({});
    expect(submitRiskOf('button', null, [otp, plain])).toEqual({});
  });

  it('取不到所属表单的事实按敏感：判不出是哪一类', () => {
    expect(submitRiskOf('button', 'unknown', [])).toEqual({ click: 'unknown', enter: 'unknown' });
    expect(submitRiskOf('textbox', 'unknown', [])).toEqual({ enter: 'unknown' });
    expect(submitRiskOf('generic', 'unknown', [])).toEqual({});
  });

  it('文档里表单外的字段取不到时，不在表单里的按钮按敏感', () => {
    expect(submitRiskOf('button', null, 'unknown')).toEqual({
      click: 'unknown',
      enter: 'unknown',
    });
    expect(submitRiskOf('button', [plain], 'unknown')).toEqual({});
  });
});

describe('可打印按键', () => {
  it('单个字符与空格算输入内容', () => {
    expect(isPrintableKey('a')).toBe(true);
    expect(isPrintableKey('7')).toBe(true);
    expect(isPrintableKey('Shift+A')).toBe(true);
    expect(isPrintableKey('Space')).toBe(true);
    expect(isPrintableKey('中')).toBe(true);
  });

  it('功能键与带控制修饰的组合不算', () => {
    expect(isPrintableKey('Enter')).toBe(false);
    expect(isPrintableKey('Tab')).toBe(false);
    expect(isPrintableKey('Backspace')).toBe(false);
    expect(isPrintableKey('ArrowLeft')).toBe(false);
    expect(isPrintableKey('Control+a')).toBe(false);
    expect(isPrintableKey('Meta+V')).toBe(false);
  });
});
