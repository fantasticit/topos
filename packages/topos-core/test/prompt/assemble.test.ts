import { describe, expect, it } from 'vitest';

import type { PromptContext, PromptError, PromptSection } from '@/prompt';
import { assemblePrompt, parsePromptSection, promptHashOf } from '@/prompt';

import { captureError } from './support';

/** 一个不读文件的节：装配只关心 order / when / render，正文从哪来是别的模块的事。 */
function section(
  id: string,
  order: number,
  body: string,
  when?: (context: PromptContext) => boolean,
): PromptSection {
  const base = { id, order, source: `mem:${id}`, render: () => body };
  return when === undefined ? base : { ...base, when };
}

describe('提示词分节装配', () => {
  it('按 order 升序拼接各节，与传入顺序无关', () => {
    const assembled = assemblePrompt([
      section('language', 90, '始终用中文回答。'),
      section('identity', 0, '你是一个通用 agent。'),
      section('safety', 40, '越过边界前必须请求批准。'),
    ]);

    expect(assembled.text).toBe(
      ['你是一个通用 agent。', '越过边界前必须请求批准。', '始终用中文回答。'].join('\n\n'),
    );
    expect(assembled.sections.map((entry) => entry.id)).toEqual(['identity', 'safety', 'language']);
  });

  it('when 为假的节不出现在结果里，也不出现在来源清单里', () => {
    const assembled = assemblePrompt(
      [
        section('identity', 0, '你是一个通用 agent。'),
        section('workspace', 10, '工作区已挂载。', (context) => context.flags?.workspace === true),
        section('tools', 20, '你可以调用工具。', (context) => context.flags?.tools === true),
      ],
      { flags: { workspace: false, tools: true } },
    );

    expect(assembled.text).toBe(['你是一个通用 agent。', '你可以调用工具。'].join('\n\n'));
    expect(assembled.sections.map((entry) => entry.id)).toEqual(['identity', 'tools']);
  });

  it('order 相同时按 id 定序——顺序不确定就等于指纹不可复现', () => {
    const forward = assemblePrompt([section('b', 50, 'B'), section('a', 50, 'A')]);
    const backward = assemblePrompt([section('a', 50, 'A'), section('b', 50, 'B')]);

    expect(forward.text).toBe('A\n\nB');
    expect(backward.hash).toBe(forward.hash);
  });

  it('同一个 id 出现两次直接拒绝，不做静默去重', () => {
    const error = captureError(() =>
      assemblePrompt([section('safety', 40, '版本一'), section('safety', 41, '版本二')]),
    );

    expect((error as PromptError).code).toBe('DUPLICATE_SECTION_ID');
  });

  it('一节都没启用时抛错——空系统提示词是配置事故，不是合法结果', () => {
    const error = captureError(() =>
      assemblePrompt([section('identity', 0, '你是一个通用 agent。', () => false)]),
    );

    expect((error as PromptError).code).toBe('EMPTY_ASSEMBLY');
  });

  it('插值把 {{var}} 换成上下文变量', () => {
    const parsed = parsePromptSection(
      '/prompts/10-workspace.md',
      '---\nid: workspace\norder: 10\n---\n工作区根目录是 {{ workspaceRoot }}。\n',
    );
    const assembled = assemblePrompt([parsed], { vars: { workspaceRoot: '/srv/files' } });

    expect(assembled.text).toBe('工作区根目录是 /srv/files。');
  });

  it('变量缺失时抛错，绝不把 {{workspaceRoot}} 原样漏给模型', () => {
    const parsed = parsePromptSection(
      '/prompts/10-workspace.md',
      '---\nid: workspace\norder: 10\n---\n工作区根目录是 {{workspaceRoot}}。\n',
    );
    const error = captureError(() => assemblePrompt([parsed]));

    expect((error as PromptError).code).toBe('MISSING_VAR');
    expect((error as PromptError).message).toContain('workspaceRoot');
  });
});

describe('装配结果的指纹', () => {
  it('正文一致则指纹一致，正文变一个字就变', () => {
    const one = assemblePrompt([section('identity', 0, '你是一个通用 agent。')]);
    const same = assemblePrompt([section('identity', 0, '你是一个通用 agent。')]);
    const changed = assemblePrompt([section('identity', 0, '你是一个通用 agent!')]);

    expect(same.hash).toBe(one.hash);
    expect(changed.hash).not.toBe(one.hash);
  });

  it('正文相同但来源不同时指纹也不同——归因要区分"同一段话从哪来"', () => {
    const fromCore = assemblePrompt([
      { id: 'domain', order: 50, source: '/prompts/50-domain.md', render: () => '领域说明' },
    ]);
    const fromPlugin = assemblePrompt([
      { id: 'domain', order: 50, source: '/plugins/x/50-domain.md', render: () => '领域说明' },
    ]);

    expect(fromCore.text).toBe(fromPlugin.text);
    expect(fromCore.hash).not.toBe(fromPlugin.hash);
  });

  it('指纹可由公开字段复算——事件里存的东西自身可核验', () => {
    const assembled = assemblePrompt([
      section('identity', 0, '你是一个通用 agent。'),
      section('safety', 40, '越过边界前必须请求批准。'),
    ]);

    expect(promptHashOf(assembled.text, assembled.sources)).toBe(assembled.hash);
  });

  it('遥测带上指纹与各节来源路径，否则回答不了"这次用的是哪一版提示词"', () => {
    const assembled = assemblePrompt([
      section('identity', 0, '你是一个通用 agent。'),
      section('safety', 40, '越过边界前必须请求批准。'),
    ]);

    expect(assembled.telemetry['topos.prompt.hash']).toBe(assembled.hash);
    expect(assembled.telemetry['topos.prompt.sections']).toBe('mem:identity,mem:safety');
    expect(assembled.telemetry['topos.prompt.section_count']).toBe(2);
  });
});
