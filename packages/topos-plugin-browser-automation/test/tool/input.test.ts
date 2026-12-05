import { describe, expect, it } from 'vitest';
import {
  ACT_KINDS,
  BROWSER_ACTIONS,
  BROWSER_INPUT_SCHEMA,
  LIMITS,
  parseBrowserInput,
} from '@/tool/input.js';

const URL_A = 'http://127.0.0.1:8001/a';

function accepted(raw: unknown) {
  const parsed = parseBrowserInput(raw);
  if (!parsed.ok) {
    throw new Error(`rejected: ${parsed.problem}`);
  }
  return parsed.input;
}

const rejected = (raw: unknown) => parseBrowserInput(raw).ok === false;

describe('合法入参', () => {
  it('八种 action 各有一种最小写法', () => {
    expect(accepted({ action: 'open', url: URL_A })).toEqual({ action: 'open', url: URL_A });
    expect(accepted({ action: 'navigate', tabId: 't1', url: URL_A })).toMatchObject({
      tabId: 't1',
      url: URL_A,
    });
    expect(accepted({ action: 'tabs' })).toEqual({ action: 'tabs' });
    expect(accepted({ action: 'close', tabId: 't1' })).toEqual({ action: 'close', tabId: 't1' });
    expect(accepted({ action: 'snapshot', tabId: 't1', maxChars: 500 })).toMatchObject({
      maxChars: 500,
    });
    expect(accepted({ action: 'read', tabId: 't1', offset: 0, maxChars: 20_000 })).toMatchObject({
      offset: 0,
      maxChars: 20_000,
    });
  });

  it('act 的六种动作拆成内核认的动作，不带工具层的字段', () => {
    const base = { action: 'act', tabId: 't1' };
    expect(accepted({ ...base, kind: 'click', ref: '1.e1' })).toEqual({
      action: 'act',
      tabId: 't1',
      step: { kind: 'click', ref: '1.e1' },
    });
    expect(accepted({ ...base, kind: 'type', ref: '1.e1', text: '' })).toMatchObject({
      step: { kind: 'type', ref: '1.e1', text: '' },
    });
    expect(accepted({ ...base, kind: 'press', ref: '1.e1', key: 'Enter' })).toMatchObject({
      step: { kind: 'press', key: 'Enter' },
    });
    expect(accepted({ ...base, kind: 'select', ref: '1.e1', values: ['g'] })).toMatchObject({
      step: { kind: 'select', values: ['g'] },
    });
    expect(accepted({ ...base, kind: 'hover', ref: '1.e1' })).toMatchObject({
      step: { kind: 'hover' },
    });
    expect(accepted({ ...base, kind: 'scroll' })).toMatchObject({ step: { kind: 'scroll' } });
    expect(accepted({ ...base, kind: 'scroll', deltaY: -300 })).toMatchObject({
      step: { kind: 'scroll', deltaY: -300 },
    });
  });

  it('wait 的条件是文字或编号二选一', () => {
    expect(accepted({ action: 'wait', tabId: 't1', text: 'Done', state: 'hidden' })).toEqual({
      action: 'wait',
      tabId: 't1',
      condition: { text: 'Done', state: 'hidden' },
    });
    expect(accepted({ action: 'wait', tabId: 't1', ref: '1.e1', timeoutMs: 500 })).toEqual({
      action: 'wait',
      tabId: 't1',
      condition: { ref: '1.e1' },
      timeoutMs: 500,
    });
  });

  it('upload 带标签页、编号与原样路径', () => {
    const raw = { action: 'upload', tabId: 't1', ref: '1.e1', path: 'docs/a.txt' };
    expect(accepted(raw)).toEqual(raw);
  });

  it('handoff 带标签页与原样原因', () => {
    const raw = { action: 'handoff', tabId: 't1', reason: 'The site asks for a sign-in.' };
    expect(accepted(raw)).toEqual(raw);
  });
});

describe('校验层拒绝', () => {
  it.each([
    ['不是对象', 'open'],
    ['数组', [{ action: 'tabs' }]],
    ['空值', null],
    ['没有 action', { url: URL_A }],
    ['未知 action', { action: 'evaluate', script: '1' }],
    ['action 不是字符串', { action: 1 }],
    ['原型上的名字不算 action', { action: 'constructor' }],
  ])('%s', (_name, raw) => {
    expect(rejected(raw)).toBe(true);
  });

  it.each([
    ['open 缺网址', { action: 'open' }],
    ['navigate 缺标签页', { action: 'navigate', url: URL_A }],
    ['close 缺标签页', { action: 'close' }],
    ['snapshot 缺标签页', { action: 'snapshot' }],
    ['read 缺标签页', { action: 'read' }],
    ['act 缺动作种类', { action: 'act', tabId: 't1', ref: '1.e1' }],
    ['act 未知动作种类', { action: 'act', tabId: 't1', kind: 'drag', ref: '1.e1' }],
    ['click 缺编号', { action: 'act', tabId: 't1', kind: 'click' }],
    ['type 缺文字', { action: 'act', tabId: 't1', kind: 'type', ref: '1.e1' }],
    ['press 缺编号', { action: 'act', tabId: 't1', kind: 'press', key: 'Enter' }],
    ['press 缺键名', { action: 'act', tabId: 't1', kind: 'press', ref: '1.e1' }],
    ['select 缺选项', { action: 'act', tabId: 't1', kind: 'select', ref: '1.e1' }],
    ['wait 既没有文字也没有编号', { action: 'wait', tabId: 't1' }],
    ['wait 文字与编号都给了', { action: 'wait', tabId: 't1', text: 'a', ref: '1.e1' }],
    ['upload 缺路径', { action: 'upload', tabId: 't1', ref: '1.e1' }],
    ['upload 缺编号', { action: 'upload', tabId: 't1', path: 'a.txt' }],
    ['handoff 缺原因', { action: 'handoff', tabId: 't1' }],
    ['handoff 缺标签页', { action: 'handoff', reason: 'sign-in' }],
  ])('缺字段：%s', (_name, raw) => {
    expect(rejected(raw)).toBe(true);
  });

  it.each([
    ['open 带了标签页', { action: 'open', url: URL_A, tabId: 't1' }],
    ['tabs 带了网址', { action: 'tabs', url: URL_A }],
    ['click 带了文字', { action: 'act', tabId: 't1', kind: 'click', ref: '1.e1', text: 'x' }],
    ['read 带了动作种类', { action: 'read', tabId: 't1', kind: 'click' }],
    ['未知字段', { action: 'snapshot', tabId: 't1', selector: '#a' }],
    ['原型上的名字', { action: 'tabs', constructor: 'x' }],
  ])('多余字段：%s', (_name, raw) => {
    expect(rejected(raw)).toBe(true);
  });

  it.each([
    ['网址为空', { action: 'open', url: '' }],
    ['网址过长', { action: 'open', url: `http://127.0.0.1/${'a'.repeat(LIMITS.url)}` }],
    ['网址不是字符串', { action: 'open', url: 1 }],
    ['标签页为空', { action: 'close', tabId: '' }],
    ['快照长度为零', { action: 'snapshot', tabId: 't1', maxChars: 0 }],
    ['快照长度超上限', { action: 'snapshot', tabId: 't1', maxChars: LIMITS.contentChars + 1 }],
    ['读取长度超上限', { action: 'read', tabId: 't1', maxChars: LIMITS.contentChars + 1 }],
    ['读取长度不是整数', { action: 'read', tabId: 't1', maxChars: 1.5 }],
    ['偏移为负', { action: 'read', tabId: 't1', offset: -1 }],
    ['偏移是字符串', { action: 'read', tabId: 't1', offset: '0' }],
    ['等待超上限', { action: 'wait', tabId: 't1', text: 'a', timeoutMs: LIMITS.waitMs + 1 }],
    ['等待为零', { action: 'wait', tabId: 't1', text: 'a', timeoutMs: 0 }],
    ['等待状态未知', { action: 'wait', tabId: 't1', text: 'a', state: 'gone' }],
    ['滚动超范围', { action: 'act', tabId: 't1', kind: 'scroll', deltaY: LIMITS.scroll + 1 }],
    ['选项为空表', { action: 'act', tabId: 't1', kind: 'select', ref: '1.e1', values: [] }],
    ['上传路径为空', { action: 'upload', tabId: 't1', ref: '1.e1', path: '' }],
    [
      '上传路径过长',
      { action: 'upload', tabId: 't1', ref: '1.e1', path: 'a'.repeat(LIMITS.path + 1) },
    ],
    ['接管原因为空', { action: 'handoff', tabId: 't1', reason: '' }],
    ['接管原因过长', { action: 'handoff', tabId: 't1', reason: 'a'.repeat(LIMITS.reason + 1) }],
    ['选项含非字符串', { action: 'act', tabId: 't1', kind: 'select', ref: '1.e1', values: [1] }],
    [
      '输入文字过长',
      { action: 'act', tabId: 't1', kind: 'type', ref: '1.e1', text: 'a'.repeat(LIMITS.text + 1) },
    ],
  ])('越界值：%s', (_name, raw) => {
    expect(rejected(raw)).toBe(true);
  });
});

describe('给模型的参数模式', () => {
  it('列出的 action 与动作种类就是校验认的那一份', () => {
    const properties = BROWSER_INPUT_SCHEMA.properties as Record<string, { enum?: unknown }>;
    expect(properties.action?.enum).toEqual(BROWSER_ACTIONS);
    expect(properties.kind?.enum).toEqual(ACT_KINDS);
    expect(BROWSER_INPUT_SCHEMA.required).toEqual(['action']);
  });

  it('模式里的每个字段至少被一种合法写法接受，没有校验不认的字段', () => {
    const samples: Record<string, unknown> = {
      url: { action: 'open', url: URL_A },
      tabId: { action: 'close', tabId: 't1' },
      kind: { action: 'act', tabId: 't1', kind: 'hover', ref: '1.e1' },
      ref: { action: 'act', tabId: 't1', kind: 'click', ref: '1.e1' },
      text: { action: 'act', tabId: 't1', kind: 'type', ref: '1.e1', text: 'x' },
      key: { action: 'act', tabId: 't1', kind: 'press', ref: '1.e1', key: 'Tab' },
      values: { action: 'act', tabId: 't1', kind: 'select', ref: '1.e1', values: ['a'] },
      deltaY: { action: 'act', tabId: 't1', kind: 'scroll', deltaY: 1 },
      maxChars: { action: 'read', tabId: 't1', maxChars: 1 },
      offset: { action: 'read', tabId: 't1', offset: 1 },
      state: { action: 'wait', tabId: 't1', text: 'a', state: 'visible' },
      timeoutMs: { action: 'wait', tabId: 't1', text: 'a', timeoutMs: 1 },
      path: { action: 'upload', tabId: 't1', ref: '1.e1', path: 'a.txt' },
      reason: { action: 'handoff', tabId: 't1', reason: 'sign-in' },
    };
    const fields = Object.keys(BROWSER_INPUT_SCHEMA.properties).filter((name) => name !== 'action');
    expect(fields.sort()).toEqual(Object.keys(samples).sort());
    for (const name of fields) {
      expect(parseBrowserInput(samples[name]), name).toMatchObject({ ok: true });
    }
  });
});
