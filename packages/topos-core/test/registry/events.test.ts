import { describe, expect, it, vi } from 'vitest';

import {
  EVENT_DOMAINS,
  EventModeConflictError,
  createEventBus,
  defineEvent,
  defineWaterfall,
  qualifiedName,
} from '@/registry/events';

interface StepPayload {
  readonly text: string;
}

/** 在飞工作的拦截点：审批、压缩触发、工作项注入都挂在这一类事件上。 */
const preStep = defineWaterfall<StepPayload, string>('agent', 'pre-step');
/** 接缝策略的拦截点，返回 Promise——异步链条必须同样成立。 */
const preExecute = defineWaterfall<StepPayload, Promise<string>>('capability', 'tools/pre-execute');
/** 持久事实：只做通知，不给拦截机会。 */
const messageAppended = defineEvent<StepPayload>('session', 'message.appended');

describe('registry/events 事件定义', () => {
  it('三个域齐备：会话事实、在飞工作、接缝策略', () => {
    expect(EVENT_DOMAINS).toEqual(['session', 'agent', 'capability']);
  });

  it('限定名由域与事件名拼成，同名事件因此不会跨域串台', () => {
    expect([qualifiedName(preStep), qualifiedName(messageAppended)]).toEqual([
      'agent/pre-step',
      'session/message.appended',
    ]);
  });

  it('会话域拒绝瀑布事件——既成事实不该给人中途拦下的机会', () => {
    expect(() => defineWaterfall<StepPayload, string>('session', 'message.appended')).toThrow(
      /session/,
    );
  });
});

describe('registry/events 瀑布语义', () => {
  it('监听器不委托则链条中断，后续监听器与默认处理都不发生', () => {
    const bus = createEventBus();
    const downstream = vi.fn((payload: StepPayload) => payload.text);
    const fallback = vi.fn(() => '默认处理');

    bus.use(preStep, () => '被拦下');
    bus.use(preStep, (payload, next) => {
      downstream(payload);
      return next();
    });

    const result = bus.run(preStep, { text: '原文' }, fallback);

    expect(result).toBe('被拦下');
    expect([downstream.mock.calls.length, fallback.mock.calls.length]).toEqual([0, 0]);
  });

  it('逐个委托时按注册顺序依次执行，最终到达默认处理', () => {
    const bus = createEventBus();
    const trace: string[] = [];

    bus.use(preStep, (_payload, next) => {
      trace.push('第一个');
      return next();
    });
    bus.use(preStep, (_payload, next) => {
      trace.push('第二个');
      return next();
    });

    const result = bus.run(preStep, { text: '原文' }, () => {
      trace.push('默认处理');
      return '原文';
    });

    expect(trace).toEqual(['第一个', '第二个', '默认处理']);
    expect(result).toBe('原文');
  });

  it('拦截器可加工下游结果，返回值沿链条逐层回传', () => {
    const bus = createEventBus();

    bus.use(preStep, (_payload, next) => `[外层 ${next()}]`);
    bus.use(preStep, (_payload, next) => `<内层 ${next()}>`);

    expect(bus.run(preStep, { text: '核心' }, (): string => '核心')).toBe('[外层 <内层 核心>]');
  });

  it('异步链条同样成立：拦截器可等待下游结果再决定放行', async () => {
    const bus = createEventBus();
    const trace: string[] = [];

    bus.use(preExecute, async (_payload, next) => {
      trace.push('请求审批');
      const answer = await next();
      trace.push('审批返回');
      return answer;
    });

    const result = await bus.run(preExecute, { text: '写文件' }, async () => {
      trace.push('实际执行');
      return '已执行';
    });

    expect(result).toBe('已执行');
    expect(trace).toEqual(['请求审批', '实际执行', '审批返回']);
  });

  it('无拦截器时直接落到默认处理', () => {
    const bus = createEventBus();

    expect(bus.run(preStep, { text: '原文' }, () => '默认处理')).toBe('默认处理');
  });

  it('撤销后的拦截器不再进入链条', () => {
    const bus = createEventBus();
    const intercept = vi.fn((): string => '被拦下');
    const dispose = bus.use(preStep, intercept);

    dispose();

    expect(bus.run(preStep, { text: '原文' }, () => '默认处理')).toBe('默认处理');
    expect([intercept.mock.calls.length, bus.listenerCount(preStep)]).toEqual([0, 0]);
  });

  it('派发途中被撤销的拦截器当场失效，不会因为已进链而被照旧调用', () => {
    const bus = createEventBus();
    const late = vi.fn((_payload: StepPayload, next: () => string) => next());
    const disposeLate = { current: (): void => undefined };

    bus.use(preStep, (_payload, next) => {
      disposeLate.current();
      return next();
    });
    disposeLate.current = bus.use(preStep, late);

    expect(bus.run(preStep, { text: '原文' }, () => '默认处理')).toBe('默认处理');
    expect(late).toHaveBeenCalledTimes(0);
  });
});

describe('registry/events 串行语义', () => {
  it('监听器按注册顺序逐个执行完，异步监听器被等待而非并发', async () => {
    const bus = createEventBus();
    const trace: string[] = [];

    bus.on(messageAppended, async (payload) => {
      await Promise.resolve();
      trace.push(`第一个:${payload.text}`);
    });
    bus.on(messageAppended, (payload) => {
      trace.push(`第二个:${payload.text}`);
    });

    await bus.emit(messageAppended, { text: '内容' });

    expect(trace).toEqual(['第一个:内容', '第二个:内容']);
  });

  it('监听器抛错时向上抛出，不静默吞掉', async () => {
    const bus = createEventBus();
    const later = vi.fn();
    bus.on(messageAppended, () => {
      throw new Error('落盘失败');
    });
    bus.on(messageAppended, later);

    await expect(bus.emit(messageAppended, { text: '内容' })).rejects.toThrow('落盘失败');
    expect(later).toHaveBeenCalledTimes(0);
  });

  it('撤销后的监听器不再收到事件', async () => {
    const bus = createEventBus();
    const listener = vi.fn();
    const dispose = bus.on(messageAppended, listener);

    dispose();
    await bus.emit(messageAppended, { text: '内容' });

    expect([listener.mock.calls.length, bus.listenerCount(messageAppended)]).toEqual([0, 0]);
  });

  it('同名不同域的事件互不串台', async () => {
    const bus = createEventBus();
    const sessionSide = vi.fn();
    const agentSide = vi.fn();
    bus.on(defineEvent<StepPayload>('session', 'notice'), sessionSide);
    bus.on(defineEvent<StepPayload>('agent', 'notice'), agentSide);

    await bus.emit(defineEvent<StepPayload>('agent', 'notice'), { text: '内容' });

    expect([sessionSide.mock.calls.length, agentSide.mock.calls.length]).toEqual([0, 1]);
  });
});

describe('registry/events 域与模式冲突', () => {
  it('同一限定名先串行后瀑布时明确报冲突，而不是把两类监听器混在一起', () => {
    const bus = createEventBus();
    bus.on(defineEvent<StepPayload>('agent', 'ambiguous'), vi.fn());

    expect(() =>
      bus.use(defineWaterfall<StepPayload, string>('agent', 'ambiguous'), (_payload, next) =>
        next(),
      ),
    ).toThrow(EventModeConflictError);
  });

  it('模式冲突的报错点名限定名，便于定位是谁把同一个名字定义成了两种模式', async () => {
    const bus = createEventBus();
    bus.use(preStep, (_payload, next) => next());

    await expect(
      bus.emit(defineEvent<StepPayload>('agent', 'pre-step'), { text: '内容' }),
    ).rejects.toThrow(/agent\/pre-step/);
  });
});

describe('registry/events 会话事件的持久化', () => {
  it('会话域事件可被落成日志行，重新解析后读回同样的事实', async () => {
    const bus = createEventBus();
    // 模拟 jsonl：写出的是字节而非对象引用，"重载后读回"才算数
    const disk: string[] = [];
    bus.on(messageAppended, async (payload) => {
      await Promise.resolve();
      disk.push(JSON.stringify({ type: 'message.appended', ...payload }));
    });

    await bus.emit(messageAppended, { text: '第一条' });
    await bus.emit(messageAppended, { text: '第二条' });
    const reloaded = disk.map((line) => JSON.parse(line) as { type: string; text: string });

    expect(reloaded).toEqual([
      { type: 'message.appended', text: '第一条' },
      { type: 'message.appended', text: '第二条' },
    ]);
  });
});
