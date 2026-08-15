import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { PROMPT_FLAG_NAMES, promptFlagsOf } from '@/composition';
import { assemblePrompt, parsePromptSection, PromptError } from '@/prompt';

/**
 * 组合根把「装了哪些能力」翻译成装配标志。这是 `when` 能动起来的唯一前提：
 * 少声明一个，引用它的那一节整节抛 `UNKNOWN_FLAG`。
 */
describe('组合根：提示词装配标志', () => {
  it('产出覆盖全集的 flags：逐个存在，装了的为真、没装的为假', () => {
    const flags = promptFlagsOf({
      work: {},
      permission: { respond: async () => ({ decision: 'allowed-once' }) },
      artifactTools: false,
    });

    expect(Object.keys(flags).sort()).toEqual([...PROMPT_FLAG_NAMES].sort());
    expect(flags.work).toBe(true);
    expect(flags.approval).toBe(true);
    expect(flags.skills).toBe(true);
    expect(flags.workflow).toBe(false);
    expect(flags.artifacts).toBe(false);
    expect(flags.subagent).toBe(false);
    expect(flags.compaction).toBe(false);
    expect(flags.memory).toBe(false);
    expect(flags.team).toBe(false);
  });

  /**
   * 记忆此前**根本不在这张表里**：工具装上了、工具描述也写清楚了，
   * 而系统提示词从头到尾没提过"你有记忆"。模型只有在扫工具表时才可能注意到它，
   * 于是"记住我叫小明"得到的是一次 `Write`——实测撞到的就是这个形态。
   */
  it('装了记忆，记忆那一节才装得上', () => {
    expect(promptFlagsOf({ memory: {} }).memory).toBe(true);
    expect(promptFlagsOf({}).memory).toBe(false);
  });

  it('装了团队，团队那一节才装得上', () => {
    expect(promptFlagsOf({ team: { actor: { team: 't', role: 'leader' } } }).team).toBe(true);
    expect(promptFlagsOf({}).team).toBe(false);
  });

  it('未声明的标志让装配失败，错误指出是哪一节引用了哪个标志', () => {
    const section = parsePromptSection(
      '/prompts/99-typo.md',
      '---\nid: typo\norder: 91\nwhen: toolz\n---\n不该出现。\n',
    );

    try {
      assemblePrompt([section], { flags: promptFlagsOf({}) });
      expect.fail('应当抛 UNKNOWN_FLAG');
    } catch (error) {
      expect(error).toBeInstanceOf(PromptError);
      expect((error as PromptError).code).toBe('UNKNOWN_FLAG');
      expect((error as PromptError).details).toMatchObject({
        flag: 'toolz',
        source: '/prompts/99-typo.md',
      });
    }
  });

  it('不装 work 时 approval 与 workflow 必须为假——即便调用方声明了通道或流程配置', () => {
    const flags = promptFlagsOf({
      permission: {},
      workflow: {},
    });

    expect(flags.work).toBe(false);
    expect(flags.approval).toBe(false);
    expect(flags.workflow).toBe(false);
  });

  it('能力 → 标志的翻译只有一处：src/composition 里不许有第二份重算', async () => {
    const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
    const compositionDir = path.join(packageRoot, 'src', 'composition');
    const names = (await readdir(compositionDir)).filter((name) => name.endsWith('.ts'));
    const definers: string[] = [];

    for (const name of names) {
      const source = await readFile(path.join(compositionDir, name), 'utf8');
      if (/export function promptFlagsOf\(/.test(source)) {
        definers.push(name);
      }
    }

    expect(definers).toEqual(['prompt-flags.ts']);
  });
});
