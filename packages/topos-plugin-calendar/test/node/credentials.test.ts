import { expect, it, vi } from 'vitest';
import { calendarCredentials } from '@/node/credentials.js';

it('日历只经peers请求声明的凭据owner并映射原有槽位', async () => {
  const call = vi.fn(async () => ({ credential: { token: 'stored' } }));
  const signal = new AbortController().signal;
  const port = calendarCredentials({ call } as never, signal);
  expect(await port.readSecret('calendar-outlook')).toEqual({ token: 'stored' });
  expect(call).toHaveBeenLastCalledWith(
    '@topos/plugin-assistant-channels',
    'connector.credentials.read',
    { slot: 'outlook' },
    { signal },
  );
  await port.writeSecret('calendar-qq', undefined);
  expect(call).toHaveBeenLastCalledWith(
    '@topos/plugin-assistant-channels',
    'connector.credentials.write',
    { slot: 'qq', credential: null },
    { signal },
  );
  await expect(port.readSecret('unowned')).rejects.toThrow();
  expect(() => calendarCredentials(undefined, signal)).toThrow();
});
