import { afterEach, expect, it, vi } from 'vitest';
import {
  appUiActivationFailures,
  appUiActivationWarnings,
  reportUiActivationFailure,
  reportUiActivationWarning,
  subscribeUiActivationFailures,
  subscribeUiActivationWarnings,
} from '@/ui-activation-failures.js';

afterEach(() => {
  appUiActivationFailures.clear();
  appUiActivationWarnings.clear();
});

it('同owner警告与错误互不覆盖，迟到订阅分别重放，撤销后不再收到消息', () => {
  reportUiActivationFailure('fixture', new Error('failed'));
  reportUiActivationWarning('fixture', 'fallback');
  const errors = vi.fn();
  const warnings = vi.fn();
  const offErrors = subscribeUiActivationFailures(errors);
  const offWarnings = subscribeUiActivationWarnings(warnings);
  expect(errors).toHaveBeenCalledTimes(1);
  expect(errors).toHaveBeenCalledWith('fixture', 'failed');
  expect(warnings).toHaveBeenCalledWith('fixture', 'fallback');
  offErrors();
  offWarnings();
  reportUiActivationWarning('fixture', 'another fallback');
  expect(warnings).toHaveBeenCalledTimes(1);
  expect(appUiActivationFailures.get('fixture')).toBe('failed');
});

it('坏警告观察者不会阻止正常观察者，出口错误仍保留诊断', () => {
  const offBroken = subscribeUiActivationWarnings(() => {
    throw new Error('出口失效');
  });
  const seen = vi.fn();
  const offSeen = subscribeUiActivationWarnings(seen);
  reportUiActivationWarning('fixture', 'fallback');
  expect(seen).toHaveBeenCalledTimes(1);
  expect(appUiActivationFailures.has('topos.app:feedback')).toBe(true);
  offBroken();
  offSeen();
});
