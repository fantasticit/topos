/**
 * 现场导出的脱敏（tasks 6.1 / 6.2，spec「可复现的现场导出」）。
 *
 * 本文件守的是**白名单**这一条，而不是"某几个已知的敏感字段被抹掉了"。
 * 区别在断言的形态上：黑名单式的测试写成"密码字段变成了占位符"，
 * 白名单式的测试写成"**一个规则没见过的字段根本没出现**"——后者才是能随
 * `@topos/core` 一起长的那种断言，因为它不需要预先知道下一个敏感字段叫什么。
 *
 * **本文件不含任何真实凭证。** 出现的每一串都是当场构造的假值，且刻意不像
 * 任何厂商的形状——正因为不像，才能证明抹掉它靠的是"我们知道本次用的是它"，
 * 而不是"它长得像凭证"。
 */
import type { SessionEvent } from '@topos/core';
import { describe, expect, it } from 'vitest';

import { ENV_KEYS } from '@/commands/config.js';
import {
  CONFIG_RULES,
  REPORT_PLACEHOLDER,
  SESSION_EVENT_RULES,
  applyMap,
  createRedactor,
  hostOnly,
  redactConfig,
  redactSessionEvent,
  redactSpan,
} from '@/report/redact.js';

/** 构造的假凭证：不带任何厂商前缀，任何模式规则都认不出它。 */
const FAKE_CREDENTIAL = 'zzk-test-credential-not-real-0000';

const redactor = createRedactor([FAKE_CREDENTIAL]);
const plain = createRedactor([]);

describe('未登记的字段默认不导出（tasks 6.2）', () => {
  it('规则没见过的键连同它的值一起消失，只留一个计数', () => {
    const applied = applyMap({ known: 'scalar' }, { known: 'kept', surprise: 'canary' }, plain);

    expect(applied.value).toEqual({ known: 'kept' });
    expect(applied.omitted).toBe(1);
  });

  it('**连字段名也不导出**——名字本身就可能是线索', () => {
    const applied = applyMap({ known: 'scalar' }, { known: 'kept', internalTokenHint: 'x' }, plain);

    expect(Object.keys(applied.value)).toEqual(['known']);
  });

  it('登记过但类型对不上，同样丢弃并计数——登记的是形态，不只是名字', () => {
    const applied = applyMap({ count: 'scalar', note: 'text' }, { count: {}, note: 42 }, plain);

    expect(applied.value).toEqual({});
    expect(applied.omitted).toBe(2);
  });

  it('嵌套结构逐层登记：内层的陌生字段照样出不去', () => {
    const applied = applyMap(
      { calls: { list: { callId: 'scalar' } } },
      { calls: [{ callId: 'c1', secretHandle: 'canary' }] },
      plain,
    );

    expect(applied.value).toEqual({ calls: [{ callId: 'c1' }] });
    expect(applied.omitted).toBe(1);
  });

  it('登记成列表却给了个非列表：丢弃，不去猜它想表达什么', () => {
    const applied = applyMap({ calls: { list: { callId: 'scalar' } } }, { calls: 'nope' }, plain);

    expect(applied.value).toEqual({});
    expect(applied.omitted).toBe(1);
  });

  it('整个源不是对象时给出空结果而不是崩掉', () => {
    expect(applyMap({ a: 'scalar' }, 'not-an-object', plain)).toEqual({ value: {}, omitted: 1 });
  });
});

describe('自由文本层：本次真正在用的凭证被字面量抹掉', () => {
  it('一串谁都认不出的凭证照样被抹掉——靠的是"我们知道是它"', () => {
    const text = redactor.text(`调用失败，用的是 ${FAKE_CREDENTIAL}`);

    expect(text).not.toContain(FAKE_CREDENTIAL);
    expect(text).toContain(REPORT_PLACEHOLDER);
  });

  it('没把凭证告诉脱敏器时，同一串就留在了原地——这正是白名单必须在结构层兜底的理由', () => {
    expect(plain.text(`用的是 ${FAKE_CREDENTIAL}`)).toContain(FAKE_CREDENTIAL);
  });

  it('协议不解释的载荷整体降级成脱敏后的文本，不按结构放行', () => {
    const payload = redactor.payload({ command: `curl -H "auth: ${FAKE_CREDENTIAL}"` });

    expect(payload).not.toContain(FAKE_CREDENTIAL);
    expect(JSON.parse(payload) as { command: string }).toHaveProperty('command');
  });
});

describe('绝对路径根换成标签，账户名不出包', () => {
  const aliased = createRedactor(
    [],
    [
      { value: '/Users/somebody/.topos/users/local/workspaces/w/files', label: '<workspace>' },
      { value: '/Users/somebody/.topos', label: '<agent-home>' },
    ],
  );

  it('工具输出里的绝对路径不再带着本机账户名', () => {
    const text = aliased.text('已写入 /Users/somebody/.topos/users/local/workspaces/w/files/a.txt');

    expect(text).toBe('已写入 <workspace>/a.txt');
  });

  it('**长的先替**：反过来会把前缀换掉，剩下半截相对路径比不替还难读', () => {
    const text = aliased.text('日志在 /Users/somebody/.topos/users/local/workspaces/w/sessions/s1');

    expect(text).toBe('日志在 <agent-home>/users/local/workspaces/w/sessions/s1');
  });

  it('相对位置留着：那正是排障要用的信息，丢掉它等于把日志读废', () => {
    expect(
      aliased.text('/Users/somebody/.topos/users/local/workspaces/w/files/sub/deep.txt'),
    ).toContain('/sub/deep.txt');
  });

  it('路径不走凭证那条路：整串替换，绝不连着前缀后缀一起剁', () => {
    // 走 `secrets` 的话，长度 ≥6 的每一个前缀都会被抹掉，
    // 于是 `/Users/` 这种片段会在全文里到处消失。
    expect(aliased.text('另一个目录 /Users/other/project')).toBe('另一个目录 /Users/other/project');
  });

  it('空路径不参与替换——否则每个字符之间都会被插进一个标签', () => {
    const empty = createRedactor([], [{ value: '   ', label: '<nope>' }]);

    expect(empty.text('abc')).toBe('abc');
  });
});

describe('会话事件的登记表', () => {
  it('每一种会话事件都登记在册——漏一种就是整类事实静默消失', () => {
    // 表本身是 `Record<SessionEventType, …>`，漏登记编译期就红；
    // 这条断言守的是另一半：别把某一种登记成空表。
    const empty = Object.entries(SESSION_EVENT_RULES).filter(
      ([, map]) => Object.keys(map).length <= 2,
    );

    expect(empty.map(([type]) => type)).toEqual([]);
  });

  it('用户消息的正文过文本脱敏，陌生字段被丢弃', () => {
    const event = {
      type: 'user.message',
      text: `帮我用 ${FAKE_CREDENTIAL} 试一下`,
      internalTrace: 'canary',
    } as unknown as SessionEvent;
    const applied = redactSessionEvent(7, event, redactor);

    expect(applied.value?.event['text']).not.toContain(FAKE_CREDENTIAL);
    expect(applied.value?.event).not.toHaveProperty('internalTrace');
    expect([applied.value?.seq, applied.omitted]).toEqual([7, 1]);
  });

  /**
   * 能力块自带的会话事件（协议次版本 16）。
   *
   * 两件事一起钉：**`extType` 必须出去**（少了它，一份现场里所有扩展事件长得一模一样，
   * 连是哪个块写的都答不出来），而 **`payload` 只过得了文本层那道黑名单**——
   * core 不解释它，白名单也就无从登记它的字段。这是一处明知的降级，写成用例免得
   * 有人以为结构层兜住了它。
   */
  it('扩展事件：`extType` 直出，载荷整体降级成一段脱敏后的文本', () => {
    const applied = redactSessionEvent(
      9,
      {
        type: 'extension',
        extType: 'acme-notes.recalled',
        payload: { note: `顺手带了 ${FAKE_CREDENTIAL}`, count: 3 },
      },
      redactor,
    );

    expect(applied.value?.event['extType']).toBe('acme-notes.recalled');
    // 载荷仍在（否则一份现场里这条事实整个消失），但凭证原值被抹掉了。
    expect(String(applied.value?.event['payload'])).toContain('count');
    expect(String(applied.value?.event['payload'])).not.toContain(FAKE_CREDENTIAL);
  });

  it('`session.started` 的 cwd 不导出：绝对路径一律带着本机账户名', () => {
    const applied = redactSessionEvent(
      1,
      { type: 'session.started', sessionId: 's1', cwd: '/Users/somebody/code' },
      plain,
    );

    expect(applied.value?.event).toEqual({ type: 'session.started', sessionId: 's1' });
  });

  it('工具入参降级成文本；工具结果的正文照样过脱敏', () => {
    const called = redactSessionEvent(
      2,
      {
        type: 'assistant.message',
        toolCalls: [{ callId: 'c1', name: 'Bash', input: { cmd: 'ls' } }],
      },
      plain,
    );
    const result = redactSessionEvent(
      3,
      { type: 'tool.result', callId: 'c1', name: 'Bash', output: `key=${FAKE_CREDENTIAL}` },
      redactor,
    );

    expect(called.value?.event['toolCalls']).toEqual([
      { callId: 'c1', name: 'Bash', input: '{"cmd":"ls"}' },
    ]);
    expect(result.value?.event['output']).not.toContain(FAKE_CREDENTIAL);
  });

  it('延迟加载展开后的工具表带着触发它的调用标识导出（协议次版本 2）', () => {
    const applied = redactSessionEvent(
      4,
      { type: 'run.tools', runId: 'r1', tools: [], expandedBy: 'c1' },
      plain,
    );

    expect(applied.value?.event['expandedBy']).toBe('c1');
    expect(applied.omitted).toBe(0);
  });

  it('退回常驻的延迟组随工具表导出：组名、插件与原因都在，一个字段都不丢', () => {
    const applied = redactSessionEvent(
      5,
      {
        type: 'run.tools',
        runId: 'r1',
        tools: [],
        deferredFallbacks: [{ key: 'example', owner: '@fixture/a', reason: '示例原因' }],
      },
      plain,
    );

    expect(applied.value?.event['deferredFallbacks']).toEqual([
      { key: 'example', owner: '@fixture/a', reason: '示例原因' },
    ]);
    expect(applied.omitted).toBe(0);
  });

  it('**登记表上没有的事件类型整条不导出**——与未登记字段同一条规矩', () => {
    const applied = redactSessionEvent(
      9,
      { type: 'future.event', payload: 'canary' } as unknown as SessionEvent,
      plain,
    );

    expect(applied).toEqual({ value: undefined, omitted: 1 });
  });

  it('提示词节只留文件名：节 id 是绝对路径，落在 core 的安装位置下', () => {
    const applied = redactSessionEvent(
      6,
      {
        type: 'system.prompt',
        text: '系统提示词',
        sections: ['/Users/somebody/pkg/prompts/40-safety.md', 'code:registered'],
      },
      plain,
    );

    expect(applied.value?.event['sections']).toEqual(['40-safety.md', 'code:registered']);
  });

  it('名字列表非列表则丢弃', () => {
    const broken = redactSessionEvent(
      5,
      { type: 'system.prompt', text: 'p', sections: 'a.md' } as unknown as SessionEvent,
      plain,
    );

    expect(broken.value?.event).not.toHaveProperty('sections');
  });
});

describe('跨度记录', () => {
  it('只收 topos. 前缀的属性：属性是开放的，谁都能往上挂东西', () => {
    const applied = redactSpan(
      {
        name: 'model.call',
        durationMs: 12,
        attributes: { 'topos.model': 'm1', 'vendor.internal': 'canary' },
        vendorField: 'canary',
      },
      plain,
    );

    expect(applied.value).toEqual({
      name: 'model.call',
      durationMs: 12,
      attributes: { 'topos.model': 'm1' },
    });
  });

  it('一条属性都没留下时不造一个空对象——"没记"不该看起来像"记了个空"', () => {
    const applied = redactSpan({ name: 'x', attributes: { 'vendor.only': 1 } }, plain);

    expect(applied.value).toEqual({ name: 'x' });
  });

  it('属性不是对象时整块丢弃', () => {
    expect(redactSpan({ name: 'x', attributes: 'nope' }, plain).value).toEqual({ name: 'x' });
  });
});

describe('配置：凭证换占位符，端点只留主机名', () => {
  const env = {
    [ENV_KEYS.baseUrl]: 'https://models.invalid.test:8443/v1/chat?token=canary',
    [ENV_KEYS.apiKey]: FAKE_CREDENTIAL,
    [ENV_KEYS.model]: 'some-model',
    [ENV_KEYS.home]: '/Users/somebody/.topos',
    TOPOS_UNREGISTERED_KNOB: 'canary',
  };

  it('凭证一律是占位符，原值不出现', () => {
    const applied = redactConfig(env, redactor);

    expect(applied.value[ENV_KEYS.apiKey]).toBe(REPORT_PLACEHOLDER);
    expect(JSON.stringify(applied.value)).not.toContain(FAKE_CREDENTIAL);
  });

  it('端点保留主机名与端口，路径、查询串与 userinfo 全丢', () => {
    expect(redactConfig(env, redactor).value[ENV_KEYS.baseUrl]).toBe(
      'https://models.invalid.test:8443',
    );
  });

  it('`TOPOS_HOME` 与未登记的键都不导出，只计数', () => {
    const applied = redactConfig(env, redactor);

    expect(Object.keys(applied.value).sort()).toEqual(
      [ENV_KEYS.baseUrl, ENV_KEYS.apiKey, ENV_KEYS.model].sort(),
    );
    expect(applied.omitted).toBe(2);
  });

  it('登记表上的键值为空时同样不导出——空值进归档只会误导', () => {
    const applied = redactConfig({ [ENV_KEYS.model]: undefined }, plain);

    expect([applied.value, applied.omitted]).toEqual([{}, 1]);
  });

  it('凭证那一条是全表唯一的 redact——其余各档都不该悄悄变成它', () => {
    expect(
      Object.entries(CONFIG_RULES)
        .filter(([, policy]) => policy === 'redact')
        .map(([key]) => key),
    ).toEqual([ENV_KEYS.apiKey]);
  });
});

describe('主机名提取', () => {
  it('userinfo 里的凭证不会被当成主机名带出来', () => {
    expect(hostOnly('https://someone:zzk-not-real@host.invalid.test/v1')).toBe(
      'https://host.invalid.test',
    );
  });

  it('解析不了就给占位符：一个不像地址的"地址"完全可能是粘错的凭证', () => {
    expect(hostOnly(FAKE_CREDENTIAL)).toBe(REPORT_PLACEHOLDER);
  });
});

it('诊断导出保留思考参数和思考历史，并对两者脱敏', () => {
  const model = redactSessionEvent(
    1,
    {
      type: 'run.model',
      runId: 'r1',
      model: 'm1',
      thinking: { effort: FAKE_CREDENTIAL },
    },
    redactor,
  );
  expect(JSON.parse(String(model.value?.event['thinking']))).toEqual({
    effort: REPORT_PLACEHOLDER,
  });
  expect(model.omitted).toBe(0);
  const assistant = redactSessionEvent(
    2,
    {
      type: 'assistant.message',
      reasoning: `分析 ${FAKE_CREDENTIAL}`,
      toolCalls: [],
    },
    redactor,
  );
  expect(assistant.value?.event['reasoning']).toBe(`分析 ${REPORT_PLACEHOLDER}`);
  expect(assistant.omitted).toBe(0);
  const legacy = redactSessionEvent(
    3,
    { type: 'assistant.message', text: '历史正文', toolCalls: [] },
    plain,
  );
  expect(legacy.value?.event).not.toHaveProperty('reasoning');
});

describe('核心工具收据的现场导出', () => {
  it('恢复引用可审计，正文继续脱敏且未登记载荷不能混入导出', () => {
    const event = {
      type: 'session.tool-output-receipts',
      version: 1,
      sourceSessionId: 's',
      baseThroughSeq: 4,
      receipts: [
        {
          targetSeq: 3,
          targetDigest: 'digest',
          path: 'output',
          output: `收据内凭证 ${FAKE_CREDENTIAL}`,
          locator: 'opaque-body',
          bytes: 15,
          sourceKind: 'recorded-body',
          internalExtra: 'unregistered-canary',
        },
      ],
    } as SessionEvent;
    const exported = redactSessionEvent(5, event, redactor);
    const serialized = JSON.stringify(exported.value);
    expect(serialized).not.toContain(FAKE_CREDENTIAL);
    expect(serialized).not.toContain('unregistered-canary');
    expect(serialized).toContain('opaque-body');
    expect(exported.omitted).toBeGreaterThan(0);
  });
});
