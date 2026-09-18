import { expect, it } from 'vitest';
import { unavailableReason } from '@/features/external-agent/model/availability.js';

it('只有明确不可用的状态禁止选择，未知认证不冒充不可用', () => {
  const states = [
    'not-installed',
    'incompatible',
    'not-authenticated',
    'auth-unknown',
    'ready',
  ] as const;
  expect(states.filter((state) => unavailableReason({ state }) !== undefined)).toEqual([
    'not-installed',
    'incompatible',
    'not-authenticated',
  ]);
  expect(unavailableReason(undefined)).toBeUndefined();
});
