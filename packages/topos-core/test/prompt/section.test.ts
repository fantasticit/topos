import { describe, expect, it } from 'vitest';

import type { PromptError, PromptSection } from '@/prompt';
import {
  CORE_ORDER_RANGE,
  PLUGIN_ORDER_RANGE,
  SAFETY_SECTION_ORDER,
  createPromptRegistry,
  loadPromptSections,
  parsePromptSection,
} from '@/prompt';

import { captureAsyncError, captureError, createFakePromptFs } from './support';

const IDENTITY_MD = '---\nid: identity\norder: 0\n---\n你是一个通用 agent。\n';

describe('提示词节的 frontmatter', () => {
  it('解析出 id / order，正文是 frontmatter 之后的全部内容', () => {
    const parsed = parsePromptSection('/prompts/00-identity.md', IDENTITY_MD);

    expect(parsed.id).toBe('identity');
    expect(parsed.order).toBe(0);
    expect(parsed.source).toBe('/prompts/00-identity.md');
    expect(parsed.render({})).toBe('你是一个通用 agent。');
  });

  it('id 缺省取文件名主干，去掉排序用的数字前缀', () => {
    const parsed = parsePromptSection(
      '/prompts/20-tools.md',
      '---\norder: 20\n---\n可用工具如下。\n',
    );

    expect(parsed.id).toBe('tools');
  });

  it('没有 frontmatter 直接拒绝——一节提示词必须自报顺序', () => {
    const error = captureError(() => parsePromptSection('/prompts/x.md', '你是一个通用 agent。\n'));

    expect((error as PromptError).code).toBe('MISSING_FRONTMATTER');
  });

  it('order 必须显式声明：文件名前缀只是给人看的，不参与定序', () => {
    const error = captureError(() =>
      parsePromptSection('/prompts/30-skills.md', '---\nid: skills\n---\n技能清单。\n'),
    );

    expect((error as PromptError).code).toBe('INVALID_ORDER');
  });

  it('order 不是整数一律拒绝', () => {
    const error = captureError(() =>
      parsePromptSection('/prompts/x.md', '---\nid: x\norder: 十\n---\n正文\n'),
    );

    expect((error as PromptError).code).toBe('INVALID_ORDER');
  });

  it('正文为空的节被拒绝——空节只会在装配结果里留下多余空行', () => {
    const error = captureError(() =>
      parsePromptSection('/prompts/x.md', '---\nid: x\norder: 1\n---\n\n  \n'),
    );

    expect((error as PromptError).code).toBe('EMPTY_SECTION');
  });

  it('未知的 frontmatter 键被忽略而非报错——与协议层同一套前向兼容态度', () => {
    const parsed = parsePromptSection(
      '/prompts/x.md',
      '---\nid: x\norder: 1\nowner: 未来的字段\n---\n正文\n',
    );

    expect(parsed.order).toBe(1);
    expect(parsed.render({})).toBe('正文');
  });
});

describe('节的启用条件', () => {
  it('when 声明的标志为真时启用，为假时不启用', () => {
    const parsed = parsePromptSection(
      '/prompts/20-tools.md',
      '---\nid: tools\norder: 20\nwhen: tools\n---\n可用工具如下。\n',
    );

    expect(parsed.when?.({ flags: { tools: true } })).toBe(true);
    expect(parsed.when?.({ flags: { tools: false } })).toBe(false);
  });

  it('支持取反：`when: !headless`', () => {
    const parsed = parsePromptSection(
      '/prompts/x.md',
      '---\nid: x\norder: 1\nwhen: "!headless"\n---\n正文\n',
    );

    expect(parsed.when?.({ flags: { headless: false } })).toBe(true);
    expect(parsed.when?.({ flags: { headless: true } })).toBe(false);
  });

  it('引用未声明的标志抛错——拼错一个字就会静默丢掉整节，包括安全约束节', () => {
    const parsed = parsePromptSection(
      '/prompts/x.md',
      '---\nid: x\norder: 1\nwhen: toolz\n---\n正文\n',
    );
    const error = captureError(() => parsed.when?.({ flags: { tools: true } }));

    expect((error as PromptError).code).toBe('UNKNOWN_FLAG');
  });

  it('条件表达式只认标志名，不做求值——提示词文件是数据，不该成为代码入口', () => {
    const error = captureError(() =>
      parsePromptSection('/prompts/x.md', '---\nid: x\norder: 1\nwhen: "a && b"\n---\n正文\n'),
    );

    expect((error as PromptError).code).toBe('INVALID_CONDITION');
  });
});

describe('从目录加载提示词', () => {
  const fs = createFakePromptFs({
    '/prompts/00-identity.md': IDENTITY_MD,
    '/prompts/40-safety.md': '---\norder: 40\n---\n越过边界前必须请求批准。\n',
    '/prompts/README.txt': '这不是提示词',
    '/prompts/notes.md.bak': '这也不是',
  });

  it('只收 .md 文件，其余一律不当作提示词', async () => {
    const sections = await loadPromptSections(fs, '/prompts');

    expect(sections.map((entry) => entry.id)).toEqual(['identity', 'safety']);
  });

  it('目录不存在时抛错而非当作零节——少一节安全约束是静默降级', async () => {
    const error = await captureAsyncError(() => loadPromptSections(fs, '/missing'));

    expect(error).toBeInstanceOf(Error);
    expect(String(error)).toContain('/missing');
  });
});

describe('插件贡献的节只能落在允许区间', () => {
  function pluginSection(order: number): PromptSection {
    return { id: `p${order}`, order, source: `/plugins/x/${order}.md`, render: () => '插件正文' };
  }

  it('区间下界严格高于安全约束节的 order', () => {
    expect(PLUGIN_ORDER_RANGE.min).toBeGreaterThan(SAFETY_SECTION_ORDER);
    expect(PLUGIN_ORDER_RANGE.max).toBeLessThan(CORE_ORDER_RANGE.max);
  });

  it('区间内的节注册成功', () => {
    const registry = createPromptRegistry();
    registry.register(pluginSection(PLUGIN_ORDER_RANGE.min), { kind: 'plugin', plugin: 'x' });

    expect(registry.sections().map((entry) => entry.id)).toEqual([`p${PLUGIN_ORDER_RANGE.min}`]);
  });

  it('插到安全约束节之前的注册被拒绝，并说明允许区间', () => {
    const registry = createPromptRegistry();
    const error = captureError(() =>
      registry.register(pluginSection(SAFETY_SECTION_ORDER - 1), { kind: 'plugin', plugin: 'x' }),
    );

    expect((error as PromptError).code).toBe('ORDER_OUT_OF_RANGE');
    expect((error as PromptError).message).toContain(String(PLUGIN_ORDER_RANGE.min));
    expect((error as PromptError).message).toContain(String(PLUGIN_ORDER_RANGE.max));
    expect(registry.sections()).toEqual([]);
  });

  it('越过上界同样被拒绝——收尾的核心节位置也不让插件占', () => {
    const registry = createPromptRegistry();
    const error = captureError(() =>
      registry.register(pluginSection(PLUGIN_ORDER_RANGE.max + 1), { kind: 'plugin', plugin: 'x' }),
    );

    expect((error as PromptError).code).toBe('ORDER_OUT_OF_RANGE');
  });

  it('核心节不受插件区间约束，但仍受整体区间约束', () => {
    const registry = createPromptRegistry();
    registry.register(pluginSection(SAFETY_SECTION_ORDER));
    const error = captureError(() => registry.register(pluginSection(CORE_ORDER_RANGE.max + 1)));

    expect((error as PromptError).code).toBe('ORDER_OUT_OF_RANGE');
    expect(registry.sections().map((entry) => entry.order)).toEqual([SAFETY_SECTION_ORDER]);
  });

  it('把插件区间配到安全约束节之前是配置错误，建注册表时就拒绝', () => {
    const error = captureError(() => createPromptRegistry({ pluginRange: { min: 0, max: 99 } }));

    expect((error as PromptError).code).toBe('INVALID_PLUGIN_RANGE');
  });

  it('撤销句柄把这次注册抹掉', () => {
    const registry = createPromptRegistry();
    const dispose = registry.register(pluginSection(60), { kind: 'plugin', plugin: 'x' });
    dispose();

    expect(registry.sections()).toEqual([]);
  });

  it('同 id 重复注册被拒绝——后者悄悄顶掉前者是最难查的提示词事故', () => {
    const registry = createPromptRegistry();
    registry.register(pluginSection(60), { kind: 'plugin', plugin: 'x' });
    const error = captureError(() =>
      registry.register({ ...pluginSection(60), order: 61 }, { kind: 'plugin', plugin: 'y' }),
    );

    expect((error as PromptError).code).toBe('DUPLICATE_SECTION_ID');
  });
});
