/** 落盘的检查结论带着类别与原始拒绝码往返；认不出的值当没写，旧结论照旧可读。 */
import { expect, it } from 'vitest';

import { EXTERNAL_AGENT_NAMESPACE, externalConfigOf } from '@/config.js';

const profile = { id: 'p', name: '示例运行时', provider: 'codex', command: 'codex', enabled: true };

function read(check: Record<string, unknown>) {
  return externalConfigOf({
    [EXTERNAL_AGENT_NAMESPACE]: {
      version: 1,
      profiles: [profile],
      checks: [{ profileId: 'p', checkedAt: 1, guideUrl: '', ...check }],
    },
  }).checks[0];
}

it('类别与拒绝码随结论读回', () => {
  expect(
    read({ state: 'check-failed', cause: 'platform-denied', reason: 'plugin-inactive' }),
  ).toMatchObject({ state: 'check-failed', cause: 'platform-denied', reason: 'plugin-inactive' });
  expect(read({ state: 'permission-required', cause: 'program-changed' })).toMatchObject({
    cause: 'program-changed',
  });
});

it('未知类别与非法拒绝码被丢掉，结论本身保留', () => {
  const check = read({ state: 'check-failed', cause: 'made-up', reason: '/private/x' });
  expect(check?.state).toBe('check-failed');
  expect(check).not.toHaveProperty('cause');
  expect(check).not.toHaveProperty('reason');
});
