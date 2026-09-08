import { describe, expect, it } from 'vitest';
import { ControlError, asRecord, requiredString } from '@/plugin/control.js';
describe('插件控制面参数和错误', () => {
  it('参数错误保留可判定的 RPC 代码', () => {
    expect(() => asRecord([], 'value')).toThrow(ControlError);
    try {
      requiredString({ id: ' ' }, 'id');
    } catch (error) {
      expect(error).toMatchObject({ code: 'INVALID_PARAMS', rpcCode: -32602 });
      return;
    }
    throw new Error('必须拒绝空标识');
  });
  it('合法参数原样保留', () => {
    const value = { id: 'one' };
    expect(asRecord(value, 'value')).toBe(value);
    expect(requiredString(value, 'id')).toBe('one');
  });
});
