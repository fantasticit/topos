import { describe, expect, it } from 'vitest';
import type { FieldFacts } from '@/kernel/driver.js';
import { classifySensitiveField, isPrintableKey } from '@/kernel/sensitive.js';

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
