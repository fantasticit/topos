/**
 * 工具入参原文 → 值：**只修没有歧义的，修不了的说清楚是"没写完"还是"写错了"**。
 *
 * 实测现场：一段三行的问题交给 `ask_user`，正文里直接敲了换行。`JSON.parse` 拒收，
 * 循环回话"多半太长被截断，请改小"，模型一遍遍删减问题再发——每次都因为同一个换行
 * 失败，看上去像"参数过多"。
 */
import { describe, expect, it } from 'vitest';

import { argumentsText, parseToolInput } from '@/model/tool-input';

describe('合法入参原样解析', () => {
  it('不经过任何修复', () => {
    expect(parseToolInput('{"prompt":["你好"]}')).toEqual({
      ok: true,
      value: { prompt: ['你好'] },
    });
  });
});

describe('没有歧义的修复', () => {
  it('字符串里的裸换行与制表符转义后解析，内容逐字保留', () => {
    const raw = '{"prompt":["第一行\n第二行\t缩进"]}';
    expect(parseToolInput(raw)).toEqual({
      ok: true,
      value: { prompt: ['第一行\n第二行\t缩进'] },
      repaired: 'control-characters',
    });
  });

  it('字符串之外的换行本来就合法，不需要修', () => {
    expect(parseToolInput('{\n  "a": 1\n}')).toEqual({ ok: true, value: { a: 1 } });
  });

  it('已经转义过的反斜杠与引号不被二次处理', () => {
    const raw = '{"a":"路径 C:\\\\temp，引号 \\"x\\"\n下一行"}';
    const parsed = parseToolInput(raw);
    expect(parsed.ok && parsed.value).toEqual({ a: '路径 C:\\temp，引号 "x"\n下一行' });
  });

  it('整段入参被原样发了两遍：取一份', () => {
    expect(parseToolInput('{"a":1}{"a":1}')).toEqual({
      ok: true,
      value: { a: 1 },
      repaired: 'duplicated',
    });
  });

  it('两份不一样就不猜', () => {
    expect(parseToolInput('{"a":1}{"a":2}').ok).toBe(false);
  });
});

describe('修不了的：分清没写完与写错了', () => {
  it('字符串没闭合：没写完', () => {
    const parsed = parseToolInput('{"path":"a.md","content":"很长');
    expect(parsed).toMatchObject({ ok: false, incomplete: true });
  });

  it('括号没闭合：没写完', () => {
    expect(parseToolInput('{"a":{"b":1}')).toMatchObject({ ok: false, incomplete: true });
  });

  /**
   * **有歧义的一律不修**：这个引号是结束字符串还是正文的一部分，猜错了就是替模型
   * 执行一次它没说过的调用。但要说清楚这是语法错误，不是长度问题。
   */
  it('字符串里没转义的双引号：写错了，附带解析器的原话', () => {
    const parsed = parseToolInput('{"prompt":["请选择"方案A"还是方案B"]}');
    expect(parsed).toMatchObject({ ok: false, incomplete: false });
    expect(parsed.ok ? '' : parsed.reason).toMatch(/position \d+/u);
  });
});

describe('arguments 字段不是字符串', () => {
  it('对象原样序列化回去，而不是当成空入参丢掉', () => {
    expect(argumentsText({ prompt: ['你好'] })).toBe('{"prompt":["你好"]}');
  });

  it('字符串原样返回，其它类型当空', () => {
    expect([argumentsText('{"a":1}'), argumentsText(undefined), argumentsText(3)]).toEqual([
      '{"a":1}',
      '',
      '',
    ]);
  });
});
