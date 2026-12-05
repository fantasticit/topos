/**
 * 判据表（唯一一处）：落盘结论 + 登录进度 + 是否检测中 → 展示态；原因行区分出处。
 * 只断言展示态名、动作标识与出处是否不同，不断言文案。
 */
import { describe, expect, it } from 'vitest';

import { ENGINE_VIEWS, engineDisplayOf, reasonOf } from '@/surface/model/engine-view.js';
import type { Availability, LoginProgress } from '@/surface/model/types.js';

const engine = { name: '示例程序', provider: 'claude' };

describe('展示态', () => {
  it.each([
    [{ state: 'ready' }, 'ready'],
    [{ state: 'not-installed' }, 'not-installed'],
    [{ state: 'permission-required', cause: 'grant-missing' }, 'grant-missing'],
    [{ state: 'permission-required' }, 'grant-missing'],
    [{ state: 'permission-required', cause: 'program-changed' }, 'program-changed'],
    [{ state: 'not-authenticated', cause: 'signed-out' }, 'signed-out'],
    [{ state: 'check-failed' }, 'check-failed'],
    [{ state: 'incompatible' }, 'incompatible'],
    [{ state: 'auth-unknown' }, 'auth-unknown'],
  ] as const)('结论 %j → %s', (check, display) => {
    expect(engineDisplayOf(check as Availability, undefined, false)).toBe(display);
  });

  it('检测中优先于任何结论与登录进度；没有结论交回 undefined', () => {
    expect(engineDisplayOf({ state: 'ready' }, { phase: 'waiting' }, true)).toBe('detecting');
    expect(engineDisplayOf(undefined, undefined, true)).toBe('detecting');
    expect(engineDisplayOf(undefined, { phase: 'waiting' }, false)).toBeUndefined();
  });

  it.each([
    ['waiting', 'login-waiting'],
    ['timed-out', 'login-timeout'],
    ['failed', 'login-failed'],
    ['starting', 'signed-out'],
    ['cancelled', 'signed-out'],
  ] as const)('尚未登录 + 登录进度 %s → %s', (phase, display) => {
    const check: Availability = { state: 'not-authenticated', cause: 'signed-out' };
    expect(engineDisplayOf(check, { phase }, false)).toBe(display);
  });

  it('认证状态未知时登录进度同样叠加；别的结论下登录进度不作数', () => {
    const waiting: LoginProgress = { phase: 'waiting' };
    expect(engineDisplayOf({ state: 'auth-unknown' }, waiting, false)).toBe('login-waiting');
    expect(engineDisplayOf({ state: 'ready' }, waiting, false)).toBe('ready');
    expect(engineDisplayOf({ state: 'permission-required' }, waiting, false)).toBe('grant-missing');
  });

  it('每行至多一个主按钮；可用态不摆图形；就绪与检测中不占输入框', () => {
    const primary = new Set(['use-local-account', 'reauthorize', 'login']);
    for (const view of Object.values(ENGINE_VIEWS)) {
      expect(view.actions.filter((action) => primary.has(action)).length).toBeLessThanOrEqual(1);
    }
    expect(ENGINE_VIEWS.ready.tone).toBeUndefined();
    expect(ENGINE_VIEWS.ready.composer).toBeUndefined();
    expect(ENGINE_VIEWS.detecting.composer).toBeUndefined();
    expect(ENGINE_VIEWS['grant-missing'].actions).toEqual(['use-local-account']);
    expect(ENGINE_VIEWS.ready.actions).toEqual(['recheck', 'revoke']);
  });
});

describe('原因行', () => {
  it('程序原文与本插件自己的话出处不同，正文原样', () => {
    const program = reasonOf(
      'check-failed',
      engine,
      { state: 'check-failed', detail: 'boom', detailSource: 'program' },
      undefined,
    );
    const own = reasonOf(
      'check-failed',
      engine,
      { state: 'check-failed', detail: 'boom' },
      undefined,
    );
    expect(program?.text).toBe('boom');
    expect(own?.text).toBe('boom');
    expect(program?.source).not.toBe(own?.source);
  });

  it('登录失败取登录进程的原文，并标为程序原文', () => {
    const failed = reasonOf(
      'login-failed',
      engine,
      { state: 'not-authenticated' },
      { phase: 'failed', detail: 'status 401' },
    );
    const program = reasonOf(
      'check-failed',
      engine,
      { state: 'check-failed', detail: 'x', detailSource: 'program' },
      undefined,
    );
    expect(failed?.text).toBe('status 401');
    expect(failed?.source).toBe(program?.source);
  });

  it('不摆原因的态、或没有原因时交回 undefined', () => {
    expect(
      reasonOf('signed-out', engine, { state: 'not-authenticated', detail: 'x' }, undefined),
    ).toBeUndefined();
    expect(reasonOf('check-failed', engine, { state: 'check-failed' }, undefined)).toBeUndefined();
    expect(
      reasonOf('login-failed', engine, { state: 'not-authenticated' }, { phase: 'failed' }),
    ).toBeUndefined();
  });
});
