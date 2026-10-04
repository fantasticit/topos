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
// 净化那两个函数今天不在 `@/prompt` 的转出面上：它们是插件接线的内部细节。
import { pluginSectionIdPrefix, sanitizePluginId } from '@/prompt/section';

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
      parsePromptSection('/prompts/30-guides.md', '---\nid: guides\n---\n使用说明。\n'),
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

/** 插件 `x` 名下一节合规的节：id 带 `x.` 前缀（见本文件末尾那组用例）。 */
function pluginSection(order: number): PromptSection {
  return { id: `x.p${order}`, order, source: `/plugins/x/${order}.md`, render: () => '插件正文' };
}

describe('插件贡献的节只能落在允许区间', () => {
  it('区间下界严格高于安全约束节的 order', () => {
    expect(PLUGIN_ORDER_RANGE.min).toBeGreaterThan(SAFETY_SECTION_ORDER);
    expect(PLUGIN_ORDER_RANGE.max).toBeLessThan(CORE_ORDER_RANGE.max);
  });

  it('区间内的节注册成功', () => {
    const registry = createPromptRegistry();
    registry.register(pluginSection(PLUGIN_ORDER_RANGE.min), { kind: 'plugin', plugin: 'x' });

    expect(registry.sections().map((entry) => entry.id)).toEqual([`x.p${PLUGIN_ORDER_RANGE.min}`]);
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
      registry.register({ ...pluginSection(60), order: 61 }, { kind: 'plugin', plugin: 'x' }),
    );

    expect((error as PromptError).code).toBe('DUPLICATE_SECTION_ID');
  });
});

/**
 * **id 前缀这道闸，防的不是难看，防的是「谁先注册谁活」。**
 *
 * `register` 撞 id 时直接抛 `DUPLICATE_SECTION_ID`。于是一个把自己的节叫 `safety` 的
 * 插件，结局取决于它与核心谁先注册——而注册顺序是目录枚举顺序，换台机器就变，
 * 且没有任何一处报错。抛出来的那条错也说不出"该改的是谁"：它只知道两个 source。
 *
 * 前缀把撞车从"运行时看运气"变成"注册时当场拒"，且拒的一定是插件那一方。
 */
describe('插件贡献的节 id 必须带插件前缀', () => {
  const PLUGIN = { kind: 'plugin', plugin: 'x' } as const;

  function sectionWithId(id: string): PromptSection {
    return { id, order: 60, source: `/plugins/x/${id}.md`, render: () => '插件正文' };
  }

  it('带前缀的照常收下', () => {
    const registry = createPromptRegistry();
    registry.register(sectionWithId('x.guide'), PLUGIN);

    expect(registry.sections().map((entry) => entry.id)).toEqual(['x.guide']);
  });

  it('不带前缀的当场拒，且没有半截状态留在注册表里', () => {
    const registry = createPromptRegistry();
    const error = captureError(() => registry.register(sectionWithId('guide'), PLUGIN));

    expect((error as PromptError).code).toBe('SECTION_ID_NOT_PREFIXED');
    expect(registry.sections()).toEqual([]);
  });

  /** 这条就是这道闸存在的全部理由：`safety` 是核心安全约束节的 id。 */
  it('插件想叫 safety 时，不再是"谁先注册谁活"，而是当场被拒', () => {
    const registry = createPromptRegistry();
    registry.register({ ...sectionWithId('safety'), order: 40 });
    const error = captureError(() => registry.register(sectionWithId('safety'), PLUGIN));

    expect((error as PromptError).code).toBe('SECTION_ID_NOT_PREFIXED');
    expect(registry.sections().map((entry) => entry.id)).toEqual(['safety']);
  });

  it('先来的是插件也一样：反过来注册，被拒的仍然是插件那一节', () => {
    const registry = createPromptRegistry();
    const error = captureError(() => registry.register(sectionWithId('safety'), PLUGIN));
    registry.register({ ...sectionWithId('safety'), order: 40 });

    expect((error as PromptError).code).toBe('SECTION_ID_NOT_PREFIXED');
    expect(registry.sections().map((entry) => entry.id)).toEqual(['safety']);
  });

  it('两个插件从此撞不上：前缀不同，id 就不可能相同', () => {
    const registry = createPromptRegistry();
    registry.register(sectionWithId('x.guide'), PLUGIN);
    registry.register({ ...sectionWithId('y.guide'), order: 61 }, { kind: 'plugin', plugin: 'y' });

    expect(registry.sections().map((entry) => entry.id)).toEqual(['x.guide', 'y.guide']);
  });

  it('错误说得出该写成什么前缀——只说"不行"帮不到插件作者', () => {
    const registry = createPromptRegistry();
    const error = captureError(() => registry.register(sectionWithId('guide'), PLUGIN));

    expect((error as PromptError).message).toContain('x.');
    expect((error as PromptError).details).toMatchObject({ id: 'guide', prefix: 'x.' });
  });

  /**
   * 前缀连那个点一起比，不是"以插件 id 开头就行"。少了这一条，插件 `x` 能注册
   * `xylophone`，而它照样撞得上一节真叫 `xylophone` 的核心节。
   */
  it('只是"以插件 id 开头"不算数：前缀带着那个点', () => {
    const registry = createPromptRegistry();
    const error = captureError(() => registry.register(sectionWithId('xylophone'), PLUGIN));

    expect((error as PromptError).code).toBe('SECTION_ID_NOT_PREFIXED');
  });

  /**
   * 前缀用**净化过**的插件 id，与提示词标志同一套字符集（`pluginPromptFlag`）。
   * 两套写法会让作者在同一份文件里写出两种拼法，而错的那一种不会有人提醒他。
   */
  it.each([
    ['@acme/thing', 'acme_thing.'],
    ['topos-plugin-weather', 'topos_plugin_weather.'],
  ])('插件 id %s 的前缀是净化过的 %s', (plugin, prefix) => {
    const registry = createPromptRegistry();
    const origin = { kind: 'plugin', plugin } as const;

    registry.register(sectionWithId(`${prefix}guide`), origin);
    const error = captureError(() => registry.register(sectionWithId(`${plugin}.guide`), origin));

    expect(registry.sections().map((entry) => entry.id)).toEqual([`${prefix}guide`]);
    expect((error as PromptError).code).toBe('SECTION_ID_NOT_PREFIXED');
  });

  /** 核心不受这道闸约束：核心节本来就该叫 `safety`，它才是被保护的那一方。 */
  it('核心来源的节不受前缀约束', () => {
    const registry = createPromptRegistry();
    registry.register({ ...sectionWithId('safety'), order: 40 });

    expect(registry.sections().map((entry) => entry.id)).toEqual(['safety']);
  });
});

/**
 * **净化结果同时喂两个地方，因此必须同时过两条正则——这两条正则不一样。**
 *
 * - 提示词标志走 `plugin.<净化>`，判据是 `FLAG_CONDITION`：首字符 `[A-Za-z_]`；
 * - 节 id 走 `<净化>.<节名>`，判据是 `ID`：首字符 `[A-Za-z0-9]`，**不许下划线**。
 *
 * 从前只有第一条被钉住，于是 `@acme/thing → _acme_thing` 在标志那一侧一路绿灯，
 * 而在节 id 那一侧对**任何** id 都是死路——带作用域的三方插件一节都发不出来。
 * 下面两组用例把两条正则各钉一遍；只钉一条正是从前漏掉这件事的原因。
 */
describe('插件 id 的净化：产出要同时过标志与节 id 两条正则', () => {
  /** `prompt/section.ts` 的 `ID`，节 id 拼成 `<净化>.<节名>` 要过它。 */
  const SECTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
  /** `prompt/section.ts` 的 `FLAG_CONDITION`，标志拼成 `plugin.<净化>` 要过它。 */
  const FLAG_CONDITION = /^(!?)([A-Za-z_][A-Za-z0-9_.]*)$/;

  /** 真实会遇到的几种包名形态，外加一个把所有坏字符堆在一起的。 */
  const IDS = [
    'plain',
    'topos-plugin-weather',
    '@acme/thing',
    '@acme/topos-plugin-weather',
    '@1acme/2thing',
    '_leading',
    'a.b-c_d/e@f',
  ];

  it.each(IDS)('%s：拼成节 id 之后过得了节 id 的正则', (id) => {
    expect(`${pluginSectionIdPrefix(id)}guide`).toMatch(SECTION_ID);
  });

  it.each(IDS)('%s：拼成 plugin.<净化> 之后过得了标志的正则', (id) => {
    expect(`plugin.${sanitizePluginId(id)}`).toMatch(FLAG_CONDITION);
  });

  /**
   * **可预测是硬判据**：这个名字要由插件作者亲手写进自己节的 `when:` 与节 id。
   * 逐字钉住映射，因为带哈希、带序号、带计数器的方案作者算不出来——等于没有名字。
   */
  it.each([
    ['plain', 'plain'],
    ['topos-plugin-weather', 'topos_plugin_weather'],
    ['@acme/thing', 'acme_thing'],
    ['@1acme/2thing', '1acme_2thing'],
  ])('%s → %s', (id, sanitized) => {
    expect(sanitizePluginId(id)).toBe(sanitized);
  });

  it('同一个 id 永远得到同一个结果，不带任何序号或计数器', () => {
    expect(sanitizePluginId('@acme/thing')).toBe(sanitizePluginId('@acme/thing'));
  });

  /**
   * **空产出必须有说法。** 一个纯符号的 id 净化完什么都不剩，而空前缀等于这道闸
   * 根本不存在：`''.` 是 `.`，任何一节都能"以它开头"吗？不能，但 `pluginPromptFlag`
   * 会合成出 `plugin.`——一个所有此类插件共用的标志。当场拒，且错误说得出是哪个包。
   */
  it.each([['@/'], ['@'], ['__'], ['---'], ['']])(
    '一个字母数字都不剩的 id（%s）当场被拒，不静默产出空串',
    (id) => {
      const error = captureError(() => sanitizePluginId(id));

      expect((error as PromptError).code).toBe('INVALID_PLUGIN_ID');
    },
  );

  it('拒的时候把插件 id 写进结构化字段——用户要删的是一个包', () => {
    const error = captureError(() => sanitizePluginId('@/'));

    expect((error as PromptError).details).toMatchObject({ plugin: '@/' });
  });

  it('前缀那一侧不会漏成一个光秃秃的点', () => {
    const error = captureError(() => pluginSectionIdPrefix('@/'));

    expect((error as PromptError).code).toBe('INVALID_PLUGIN_ID');
  });

  /**
   * **撞车面因此变宽了**（从前 `@acme/thing` 独占 `_acme_thing`，现在它挤进
   * `acme_thing` 那一格）。这不在这一层解决：撞车的几个插件提示词节都不装、并说清
   * 是哪几个，那条裁决落在组合根。这里只钉住"撞得上"这件事本身是可观测的。
   */
  it('撞车面变宽：三种写法映射到同一个净化结果', () => {
    expect(sanitizePluginId('@acme/thing')).toBe(sanitizePluginId('acme-thing'));
    expect(sanitizePluginId('acme_thing')).toBe(sanitizePluginId('acme-thing'));
  });
});
