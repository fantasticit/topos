import { describe, expect, it } from 'vitest';

import { createRegistry } from '@/registry';
import { defineEvent } from '@/registry/events';
import {
  SERVICE_UNAVAILABLE_CODE,
  ServiceUnavailableError,
  createServiceRegistry,
  defineService,
} from '@/registry/registry';

/** 一个刻意与领域无关的接缝：只要有"实现接口"这件事，就足以验证注册表。 */
interface Clock {
  now(): number;
}

interface Counter {
  bump(): number;
}

const clockSeam = defineService<Clock>('clock', '时间源');
const counterSeam = defineService<Counter>('counter', '计数器');

const fixedClock = (value: number): Clock => ({ now: () => value });

describe('registry 服务注册与解析', () => {
  it('注册后可按定义解析出提供方本身', () => {
    const registry = createServiceRegistry();
    const provider = fixedClock(42);

    registry.register(clockSeam, provider);

    expect(registry.resolve(clockSeam)).toBe(provider);
  });

  it('解析结果保留接口类型，可直接调用其方法', () => {
    const registry = createServiceRegistry();
    registry.register(clockSeam, fixedClock(7));

    // 若 resolve 返回 unknown/any，下一行要么编译不过，要么失去约束
    const elapsed: number = registry.resolve(clockSeam).now();

    expect(elapsed).toBe(7);
  });

  it('未注册即解析时抛出可读原因，并带上能力标识与错误码', () => {
    const registry = createServiceRegistry();

    let caught: unknown;
    try {
      registry.resolve(clockSeam);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableError);
    const failure = caught as ServiceUnavailableError;
    expect([failure.code, failure.serviceId]).toEqual([SERVICE_UNAVAILABLE_CODE, 'clock']);
    expect(failure.message).toContain('clock');
  });

  it('tryResolve 在无提供方时返回 undefined 而不是抛错', () => {
    const registry = createServiceRegistry();

    expect(registry.tryResolve(clockSeam)).toBeUndefined();
  });

  it('不同接缝互不干扰', () => {
    const registry = createServiceRegistry();
    registry.register(clockSeam, fixedClock(1));

    expect([registry.has(clockSeam), registry.has(counterSeam)]).toEqual([true, false]);
  });

  it('registeredIds 只列出仍有提供方的接缝', () => {
    const registry = createServiceRegistry();
    const dispose = registry.register(clockSeam, fixedClock(1));
    registry.register(counterSeam, { bump: () => 1 });

    dispose();

    expect(registry.registeredIds).toEqual(['counter']);
  });
});

describe('registry 可撤销注册', () => {
  it('撤销后再次解析失败，并说明该能力已无提供方', () => {
    const registry = createServiceRegistry();
    const dispose = registry.register(clockSeam, fixedClock(42));

    dispose();

    expect(() => registry.resolve(clockSeam)).toThrow(ServiceUnavailableError);
    expect([registry.has(clockSeam), registry.tryResolve(clockSeam)]).toEqual([false, undefined]);
  });

  it('对同一句柄连续撤销两次不抛错，也不误伤后来的注册', () => {
    const registry = createServiceRegistry();
    const first = fixedClock(1);
    const second = fixedClock(2);
    const disposeFirst = registry.register(clockSeam, first);
    registry.register(clockSeam, second);

    disposeFirst();
    disposeFirst();

    expect(registry.resolve(clockSeam)).toBe(second);
    expect(registry.providers(clockSeam)).toEqual([second]);
  });

  it('后注册者覆盖先注册者，撤销后回落到先前的提供方', () => {
    const registry = createServiceRegistry();
    const base = fixedClock(1);
    const override = fixedClock(2);
    registry.register(clockSeam, base);
    const disposeOverride = registry.register(clockSeam, override);

    expect(registry.resolve(clockSeam)).toBe(override);

    disposeOverride();

    expect(registry.resolve(clockSeam)).toBe(base);
  });

  it('高优先级压过后注册的默认实现', () => {
    const registry = createServiceRegistry();
    const preferred = fixedClock(1);
    const later = fixedClock(2);
    registry.register(clockSeam, preferred, { priority: 10 });
    registry.register(clockSeam, later);

    expect(registry.resolve(clockSeam)).toBe(preferred);
  });

  it('createRegistry 组出的两个注册面互不知晓，各自独立计数', async () => {
    const registry = createRegistry();
    const noticed = defineEvent<{ text: string }>('agent', 'noticed');
    const seen: string[] = [];

    registry.services.register(clockSeam, fixedClock(1));
    registry.events.on(noticed, (payload) => {
      seen.push(payload.text);
    });
    await registry.events.emit(noticed, { text: '内容' });

    expect(registry.services.registeredIds).toEqual(['clock']);
    expect([seen, registry.events.listenerCount(noticed)]).toEqual([['内容'], 1]);
  });

  it('providers 按优先级从高到低列出全部在册提供方', () => {
    const registry = createServiceRegistry();
    const low = fixedClock(1);
    const high = fixedClock(2);
    const middle = fixedClock(3);
    registry.register(clockSeam, low);
    registry.register(clockSeam, high, { priority: 10 });
    registry.register(clockSeam, middle, { priority: 5 });

    expect(registry.providers(clockSeam)).toEqual([high, middle, low]);
  });
});
