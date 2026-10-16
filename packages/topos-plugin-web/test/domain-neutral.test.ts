/**
 * **本包进模型的文本领域无关**：两件工具的描述与入参说明，以及结果里的固定句。
 *
 * 本包没有提示词节（`no-prompt-section.test.ts`），进模型的固定文本只有这些，所以扫的就是它们。
 * 为什么新立一份而不是进现有用例：那几份各自硬绑在自己包的目录常量上，vitest 按包跑，跨包去读
 * 别人的常量违反包边界——本仓每给一个包加模型可见资产都是这么办的。
 *
 * 两张词表**逐字搬自** `@topos/plugin-automation` 的 `test/domain-neutral.test.ts`（那一份又与
 * `@topos/plugin-wiki`、core 的 `test/composition/prompt-audits.test.ts` 同源）。不要往表上加
 * 自己想出来的词：第一张是「这批代码来自哪个宿主业务」的历史记录，第二张是内部词闸。
 */
import { describe, expect, it } from 'vitest';

import { createFetchTool, TRUNCATED_NOTE } from '@/fetch-tool';
import { CITE_NOTE, createSearchTool, renderSearch } from '@/search-tool';
import { CONVERT_TIMEOUT_HTML, UNCONVERTIBLE_HTML } from '@/convert';

const DOMAIN_WORDS = [
  'nslide',
  'ppt',
  'pptx',
  'ooxml',
  'slide',
  '幻灯',
  '演示文稿',
  '画布',
  'canvas',
  '母版',
  '版式',
  '形状',
  '图表',
  '动画',
  '编辑器',
  'workbuddy',
  'netdrive',
  '小程序',
  // 出自 `@topos/cli` 的 `test/package/layer-boundaries.test.ts`：上面那份没有它。
  'powerpoint',
];

const INTERNAL_WORDS = [
  '装配',
  '宿主',
  '接缝',
  '本项目',
  '本进程',
  '模型最容易',
  '这不是遗漏',
  '这不是限制',
  '没有任何机制',
  '没有任何东西',
  '从前',
  '以前',
  '至今仍',
  '曾经',
] as const;

/** 进模型的固定文本：工具定义（描述 + 入参模式）与结果里的固定句。 */
function modelVisibleTexts(): readonly { readonly name: string; readonly text: string }[] {
  const fetchTool = createFetchTool({
    options: () => ({ proxy: { noProxy: [] }, lookup: async () => [], allowFakeIp: false }),
    signal: () => new AbortController().signal,
  });
  const searchTool = createSearchTool({
    provider: { id: 'fixture', search: async () => ({ sources: [], truncated: false }) },
    target: { kind: 'network', protocol: 'https', host: 'search.test', port: 443 },
    signal: () => new AbortController().signal,
  });
  return [
    ...[fetchTool, searchTool].map((tool) => ({
      name: tool.name,
      text: `${tool.description}\n${JSON.stringify(tool.inputSchema)}`,
    })),
    {
      name: 'fixed',
      text: [TRUNCATED_NOTE, CITE_NOTE, UNCONVERTIBLE_HTML, CONVERT_TIMEOUT_HTML].join('\n'),
    },
    { name: 'empty-search', text: renderSearch({ sources: [], truncated: false }) },
  ];
}

describe('进模型的文本领域无关', () => {
  it('有内容——空表会让下面两条恒绿', () => {
    expect(modelVisibleTexts().every((one) => one.text.trim().length > 0)).toBe(true);
  });

  it('不出现任何宿主业务的词汇', () => {
    const hits = modelVisibleTexts().flatMap((one) =>
      DOMAIN_WORDS.filter((word) => one.text.toLowerCase().includes(word)).map(
        (word) => `${one.name}: ${word}`,
      ),
    );

    expect(hits).toEqual([]);
  });

  it('不出现内部词与替设计辩护的句式', () => {
    const hits = modelVisibleTexts().flatMap((one) =>
      INTERNAL_WORDS.filter((word) => one.text.includes(word)).map(
        (word) => `${one.name}: ${word}`,
      ),
    );

    expect(hits).toEqual([]);
  });
});
