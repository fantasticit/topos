/**
 * 专家配置的解析（tasks 1.1 / 1.5）。
 *
 * 本文件钉住的核心不是「能读出四项」，而是**读不出来时会怎样**：
 * 一份坏掉的专家配置若静默退化成一个「什么都能干」的默认专家，
 * 一个本该只读的调研专家就会拿到全权限，而没有任何地方会报错。
 * 因此每一种损坏都必须落到一个**带正确 code 的 `ExpertError`** 上。
 */
import { describe, expect, it } from 'vitest';

import { parseExpertConfig } from '@/expert/parse';
import { ExpertError, type ExpertErrorCode } from '@/expert/types';

/** 取回抛出的 `ExpertError` 本身——只断言"抛了"会漏掉 code 与 available 两处契约。 */
function caught(run: () => unknown): ExpertError {
  try {
    run();
  } catch (error) {
    if (error instanceof ExpertError) {
      return error;
    }
    throw error;
  }
  throw new Error('期望抛出 ExpertError，但调用正常返回了——静默退化正是本文件要防的事');
}

const FULL = JSON.stringify({
  name: 'researcher',
  description: '只查不改的调研专家',
  tools: ['Read', 'Glob', 'Grep'],
  optionalTools: ['Skill'],
  promptSections: ['research-discipline'],
  tier: 'fast',
  mode: 'read-only',
});

describe('专家配置解析', () => {
  it('四项声明（工具面 / 提示词分节 / 模型档位 / 文件效果模式）都读得出来', () => {
    const config = parseExpertConfig(FULL, 'researcher');

    expect(config.name).toBe('researcher');
    expect(config.description).toBe('只查不改的调研专家');
    expect(config.tools).toEqual(['Read', 'Glob', 'Grep']);
    expect(config.optionalTools).toEqual(['Skill']);
    expect(config.promptSections).toEqual(['research-discipline']);
    expect(config.tier).toBe('fast');
    expect(config.mode).toBe('read-only');
  });

  it('解析**不替配置补缺省**：缺省只在解析成实例那一处发生', () => {
    // 缺省若在两个地方各填一次，迟早有一处填成别的值，而两处都"看起来对"。
    const config = parseExpertConfig(
      JSON.stringify({ name: 'x', description: 'd', tools: [] }),
      'x',
    );

    expect(config.mode).toBeUndefined();
    expect(config.tier).toBeUndefined();
    expect(config.promptSections).toBeUndefined();
    // 可选栏缺席就是缺席，不长出一个空表——空表与缺席在往返里必须分得开。
    expect(config.optionalTools).toBeUndefined();
    expect(config.tools).toEqual([]);
  });

  it('重复声明的工具名去重后保持声明顺序', () => {
    const config = parseExpertConfig(
      JSON.stringify({ name: 'x', description: 'd', tools: ['Read', 'Glob', 'Read'] }),
      'x',
    );

    expect(config.tools).toEqual(['Read', 'Glob']);
  });
});

describe('配置损坏一律显式报错', () => {
  /** 每一行都是一种真实会发生的损坏形态，逐项列举而不是抽样。 */
  const broken: { readonly why: string; readonly text: string; readonly code: ExpertErrorCode }[] =
    [
      { why: '不是合法 JSON', text: '{ name: researcher', code: 'expert-invalid' },
      { why: '顶层是数组', text: '[]', code: 'expert-invalid' },
      { why: '顶层是字符串', text: '"researcher"', code: 'expert-invalid' },
      { why: '顶层是 null', text: 'null', code: 'expert-invalid' },
      {
        why: '缺 name',
        text: JSON.stringify({ description: 'd', tools: [] }),
        code: 'expert-invalid',
      },
      {
        why: '缺 description',
        text: JSON.stringify({ name: 'x', tools: [] }),
        code: 'expert-invalid',
      },
      {
        why: '缺 tools（白名单缺席不等于"全都给"）',
        text: JSON.stringify({ name: 'x', description: 'd' }),
        code: 'expert-invalid',
      },
      {
        why: 'description 类型不对',
        text: JSON.stringify({ name: 'x', description: 7, tools: [] }),
        code: 'expert-invalid',
      },
      {
        why: 'tools 不是数组',
        text: JSON.stringify({ name: 'x', description: 'd', tools: 'Read' }),
        code: 'expert-invalid',
      },
      {
        why: 'tools 元素不是字符串',
        text: JSON.stringify({ name: 'x', description: 'd', tools: ['Read', 3] }),
        code: 'expert-invalid',
      },
      {
        why: 'promptSections 元素不是合法分节 id',
        text: JSON.stringify({ name: 'x', description: 'd', tools: [], promptSections: ['../a'] }),
        code: 'expert-invalid',
      },
      {
        why: 'tier 类型不对',
        text: JSON.stringify({ name: 'x', description: 'd', tools: [], tier: 3 }),
        code: 'expert-invalid',
      },
      {
        why: 'mode 类型不对',
        text: JSON.stringify({ name: 'x', description: 'd', tools: [], mode: true }),
        code: 'expert-invalid',
      },
      {
        why: '文件名与配置里的 name 不一致',
        text: JSON.stringify({ name: 'writer', description: 'd', tools: [] }),
        code: 'expert-invalid',
      },
      {
        why: 'optionalTools 类型不对',
        text: JSON.stringify({ name: 'x', description: 'd', tools: [], optionalTools: 'Skill' }),
        code: 'expert-invalid',
      },
      {
        why: '同一个工具既写进 tools 又写进 optionalTools',
        text: JSON.stringify({
          name: 'x',
          description: 'd',
          tools: ['Read'],
          optionalTools: ['Read'],
        }),
        code: 'expert-invalid',
      },
      {
        why: '未知的档位',
        text: JSON.stringify({ name: 'x', description: 'd', tools: [], tier: 'genius' }),
        code: 'expert-unknown-capability',
      },
      {
        why: '未知的文件效果模式',
        text: JSON.stringify({ name: 'x', description: 'd', tools: [], mode: 'read-write' }),
        code: 'expert-unknown-capability',
      },
    ];

  for (const { why, text, code } of broken) {
    it(`${why} → ${code}`, () => {
      expect(caught(() => parseExpertConfig(text, 'x')).code).toBe(code);
    });
  }

  it('**绝不退化成一个"什么都能干"的默认专家**：每一种损坏都没有返回值', () => {
    // 这是最危险的失败形态——一个本该只读的调研专家变成全权限而毫无征兆。
    // 逐项断言"抛了"而不是"返回了某个东西"，是因为任何返回值都意味着
    // 存在一条兜底路径，而兜底路径的模式与工具面必然是某个人拍脑袋定的。
    const returned: unknown[] = [];
    for (const { text } of broken) {
      try {
        returned.push(parseExpertConfig(text, 'x'));
      } catch (error) {
        expect(error).toBeInstanceOf(ExpertError);
      }
    }

    expect(returned).toEqual([]);
  });

  it('未知模式的报错带上收到的值与合法取值，模型据此改得动', () => {
    const error = caught(() =>
      parseExpertConfig(
        JSON.stringify({ name: 'x', description: 'd', tools: [], mode: 'rw' }),
        'x',
      ),
    );

    expect(error.message).toContain('rw');
    expect(error.message).toContain('read-only');
  });
});
