import { describe, expect, it } from 'vitest';
import { parseConnectionDeclaration, connectionStatusOf } from '@/connection-declaration.js';

describe('连接公开契约', () => {
  it('未声明保持无需连接，配置块不需要插件控制方法标识', () => {
    expect(parseConnectionDeclaration(undefined)).toEqual({ kind: 'none' });
    for (const kind of ['oauth', 'apiKey', 'endpoint']) {
      expect(parseConnectionDeclaration({ kind }).kind).toBe(kind);
    }
  });
  it('拒绝重复字段、危险键、非 HTTPS 文档和未声明的字段', () => {
    for (const fields of [
      [{ key: '__proto__', label: '值' }],
      [
        { key: 'key', label: '值' },
        { key: 'key', label: '值' },
      ],
    ]) {
      expect(() => parseConnectionDeclaration({ kind: 'apiKey', fields })).toThrow();
    }
    expect(() =>
      parseConnectionDeclaration({ kind: 'oauth', docsUrl: 'javascript:alert(1)' }),
    ).toThrow();
    expect(() => parseConnectionDeclaration({ kind: 'oauth', arbitrary: true })).toThrow();
  });
  it('状态只接受闭集，账号与原因不会由启用状态推断', () => {
    expect(
      connectionStatusOf({ state: 'connected', account: { name: '甲', detail: '组织' } }).account
        ?.name,
    ).toBe('甲');
    for (const state of ['disconnected', 'needs-config', 'error', 'unavailable']) {
      expect(connectionStatusOf({ state, reason: '下一步' }).state).toBe(state);
    }
    expect(() => connectionStatusOf({ state: 'active' })).toThrow();
    expect(() =>
      connectionStatusOf({ state: 'connected', account: { token: 'secret' } }),
    ).toThrow();
  });
});
