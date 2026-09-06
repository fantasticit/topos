/**
 * 通知的**投递**（发得出去吗），策略在 `notify-policy.test.ts`。
 *
 * 这一层唯一的坏法是**静默失败**：该提醒的时候什么都没有，而没有一处报错。
 * 所以每条断言都盯着「到底发出去没有」那个返回值，而不是「有没有抛异常」。
 */
import { describe, expect, it, vi } from 'vitest';

import {
  deliverNotification,
  type NotifyGlobals,
  type NotifyPayload,
} from '@/platform/desktop/notify.js';

const PAYLOAD: NotifyPayload = { title: '等待你的确认', body: '调研万科' };

describe('投递的阶梯', () => {
  it('壳注入的钩子优先', async () => {
    const seen: NotifyPayload[] = [];
    const globals = { __TOPOS_NOTIFY: (p: NotifyPayload) => seen.push(p) } as NotifyGlobals;

    expect(await deliverNotification(globals, PAYLOAD)).toBe(true);
    expect(seen).toEqual([PAYLOAD]);
  });

  it('走 Tauri 插件，且入参形状是插件认的那个', async () => {
    const calls: { command: string; args: unknown }[] = [];
    const globals = {
      __TAURI__: {
        core: {
          invoke: async (command: string, args?: unknown) => {
            calls.push({ command, args });
            return command === 'plugin:notification|is_permission_granted' ? true : undefined;
          },
        },
      },
    } as NotifyGlobals;

    expect(await deliverNotification(globals, PAYLOAD)).toBe(true);
    expect(calls).toEqual([
      { command: 'plugin:notification|is_permission_granted', args: undefined },
      { command: 'plugin:notification|notify', args: { options: PAYLOAD } },
    ]);
  });

  it('Tauri 那条抛了（多半是没授权）就退到浏览器那条，不把整轮推送带崩', async () => {
    const made: string[] = [];
    const globals = {
      __TAURI__: {
        core: {
          invoke: async () => {
            throw new Error('notification.notify not allowed');
          },
        },
      },
      Notification: makeCtor('granted', made),
    } as unknown as NotifyGlobals;

    expect(await deliverNotification(globals, PAYLOAD)).toBe(true);
    expect(made).toEqual(['等待你的确认']);
  });

  it('浏览器还没授权时不在后台状态变化中临时索要权限', async () => {
    const made: string[] = [];
    const ask = vi.fn(async () => 'granted');
    const globals = {
      Notification: Object.assign(makeCtor('default', made), { requestPermission: ask }),
    } as unknown as NotifyGlobals;

    expect(await deliverNotification(globals, PAYLOAD)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(made).toEqual([]);
  });

  it('用户明确拒过就不再骚扰他', async () => {
    const made: string[] = [];
    const ask = vi.fn(async () => 'granted');
    const globals = {
      Notification: Object.assign(makeCtor('denied', made), { requestPermission: ask }),
    } as unknown as NotifyGlobals;

    expect(await deliverNotification(globals, PAYLOAD)).toBe(false);
    expect(ask).not.toHaveBeenCalled();
    expect(made).toEqual([]);
  });
});

describe('发不出去要说实话', () => {
  it('三条路都没有时返回 false，而不是假装发过了', async () => {
    expect(await deliverNotification({}, PAYLOAD)).toBe(false);
  });

  it('权限状态仍是默认值时返回 false', async () => {
    const globals = {
      Notification: Object.assign(makeCtor('default', []), {
        requestPermission: async () => 'denied',
      }),
    } as unknown as NotifyGlobals;

    expect(await deliverNotification(globals, PAYLOAD)).toBe(false);
  });
});

/**
 * 记账用的 `Notification` 替身：构造一次就把标题记下来。
 *
 * 返回类型标成 `Record<string, unknown>` 而不是 `unknown`：调用方要往上面
 * `Object.assign` 一个 `requestPermission`，而 `unknown` 接不住那次赋值
 * （`tsc` 报 no overload matches，但 vitest 不做类型检查，所以它只在 `tsc` 那步显形）。
 */
function makeCtor(permission: string, made: string[]): Record<string, unknown> {
  const ctor = function Fake(this: unknown, title: string) {
    made.push(title);
  } as unknown as Record<string, unknown>;
  ctor.permission = permission;
  return ctor;
}
