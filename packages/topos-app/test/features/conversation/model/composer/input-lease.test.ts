import { expect, it } from 'vitest';
import { createInputLease } from '@/features/conversation/model/composer/input-lease.js';

it('插入凭证限定草稿与版本，锁定时拒绝，成功只能消费一次', () => {
  const first = createInputLease('window-one:task-one');
  const second = createInputLease('window-two:task-one');
  const ticket = first.capture(1, 3);
  expect(second.consume(ticket, false)).toBe(false);
  expect(first.consume(ticket, true)).toBe(false);
  expect(first.consume({ ...ticket, from: 0 }, false)).toBe(false);
  expect(first.consume(ticket, false)).toBe(true);
  expect(first.consume(ticket, false)).toBe(false);
  const old = first.capture(0, 0);
  first.invalidate();
  expect(first.consume(old, false)).toBe(false);
});
