import { describe, expect, it } from 'vitest';

import { decodeServerFrame } from '@/protocol/codec';
import {
  PROTOCOL_MAJOR_VERSION,
  PROTOCOL_MINOR_VERSION,
  PROTOCOL_VERSION,
  SUPPORTED_PROTOCOL_VERSIONS,
  VERSION_MISMATCH_CODE,
  checkVersion,
  isSupportedVersion,
  readMinorVersion,
  versionFields,
  versionMismatchFrame,
} from '@/protocol/version';

describe('protocol/version 版本协商', () => {
  it('本端支持的主版本通过协商，次版本随结果一并给出', () => {
    expect(checkVersion(PROTOCOL_VERSION)).toEqual({
      ok: true,
      version: { major: PROTOCOL_MAJOR_VERSION, minor: 0 },
    });
    expect(isSupportedVersion(PROTOCOL_VERSION)).toBe(true);
  });

  it('协议版本即主版本：两个常量指同一件事', () => {
    expect(PROTOCOL_VERSION).toBe(PROTOCOL_MAJOR_VERSION);
    expect(SUPPORTED_PROTOCOL_VERSIONS).toContain(PROTOCOL_MAJOR_VERSION);
  });

  it('高于支持范围的版本被判定为 newer 并给出结构化不匹配信息', () => {
    const result = checkVersion(99);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.mismatch).toMatchObject({
      code: VERSION_MISMATCH_CODE,
      received: 99,
      relation: 'newer',
      supported: [...SUPPORTED_PROTOCOL_VERSIONS],
    });
  });

  it('低于支持范围的版本被判定为 older', () => {
    const result = checkVersion(0);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.mismatch.relation).toBe('older');
  });

  it.each([
    ['缺失', undefined],
    ['字符串', '1'],
    ['非整数', 1.5],
  ])('版本字段%s时按 unknown 处理且 received 为 null', (_name, raw) => {
    const result = checkVersion(raw);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.mismatch).toMatchObject({ received: null, relation: 'unknown' });
  });

  it('拒绝信息可读：包含收到的版本与本端支持的版本', () => {
    const result = checkVersion(99);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.mismatch.message).toContain('99');
    expect(result.mismatch.message).toContain(String(PROTOCOL_VERSION));
  });

  it('收到不支持版本的帧时不解析其载荷，直接返回版本错误', () => {
    // 载荷故意写成非法结构：若解码器先看版本，就永远碰不到它
    const hostile = JSON.stringify({
      v: 99,
      runId: 'run-1',
      seq: 1,
      ts: 1,
      kind: 'event',
      event: 42,
    });

    const decoded = decodeServerFrame(hostile);

    expect(decoded.ok).toBe(false);
    if (decoded.ok) {
      return;
    }
    expect(decoded.error.code).toBe('unsupported-version');
    expect(decoded.error.mismatch?.received).toBe(99);
  });

  it('版本不匹配可转成一个可发送的错误帧，而不是抛异常崩溃', () => {
    const result = checkVersion(99);
    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }

    const frame = versionMismatchFrame({
      runId: 'run-1',
      seq: 7,
      ts: 123,
      mismatch: result.mismatch,
    });

    expect(frame).toMatchObject({
      v: PROTOCOL_VERSION,
      runId: 'run-1',
      seq: 7,
      ts: 123,
      kind: 'event',
      event: { type: 'error', error: { code: VERSION_MISMATCH_CODE, retryable: false } },
    });
  });
});

describe('protocol/version 次版本前向兼容', () => {
  it('主版本相同、次版本更高时接受，并如实报出对端次版本', () => {
    const result = checkVersion(PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION + 7);

    expect(result).toEqual({
      ok: true,
      version: { major: PROTOCOL_MAJOR_VERSION, minor: PROTOCOL_MINOR_VERSION + 7 },
    });
  });

  it('主版本相同、次版本更低时同样接受', () => {
    const result = checkVersion(PROTOCOL_MAJOR_VERSION, 0);

    expect(result).toEqual({ ok: true, version: { major: PROTOCOL_MAJOR_VERSION, minor: 0 } });
  });

  it.each([
    ['缺失', undefined],
    ['字符串', '3'],
    ['小数', 1.5],
    ['负数', -1],
  ])('次版本%s时按 0 处理而不判错——它只是建议字段', (_name, raw) => {
    expect(readMinorVersion(raw)).toBe(0);
    expect(checkVersion(PROTOCOL_MAJOR_VERSION, raw)).toEqual({
      ok: true,
      version: { major: PROTOCOL_MAJOR_VERSION, minor: 0 },
    });
  });

  it('主版本不匹配时，次版本再高也救不回来，且被如实记录', () => {
    const result = checkVersion(99, 4);

    expect(result.ok).toBe(false);
    if (result.ok) {
      return;
    }
    expect(result.mismatch).toMatchObject({ received: 99, receivedMinor: 4, relation: 'newer' });
  });

  it('次版本为 0 时不写出 vMinor 字段，省下每帧的字节', () => {
    expect(versionFields({ major: PROTOCOL_MAJOR_VERSION, minor: 0 })).toEqual({
      v: PROTOCOL_MAJOR_VERSION,
    });
    expect(versionFields({ major: 2, minor: 0 })).toEqual({ v: 2 });
    expect(versionFields({ major: 2, minor: 5 })).toEqual({ v: 2, vMinor: 5 });
  });

  it('缺省写出本端次版本——本端多发了什么就如实声明什么', () => {
    // 本端已经有增补（enforcedBy），因此次版本必须非 0，否则老端无从知道多了东西。
    expect(PROTOCOL_MINOR_VERSION).toBeGreaterThan(0);
    expect(versionFields()).toEqual({
      v: PROTOCOL_MAJOR_VERSION,
      vMinor: PROTOCOL_MINOR_VERSION,
    });
  });
});
