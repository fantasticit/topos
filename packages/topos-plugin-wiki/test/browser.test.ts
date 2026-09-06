import { describe, expect, it } from 'vitest';
import { buildWikiSnapshot, resolveWikiLink, wikiMarkdown } from '@/browser';

const files = [
  { path: 'gen/index.md', text: '# 目录\n[[alpha|起点]]' },
  {
    path: 'gen/alpha.md',
    text: '# Alpha\n[[nested/beta#细节]] [资料](../raw/source.md) [[missing]]',
  },
  { path: 'gen/nested/beta.md', text: '# Beta\n[[alpha]]' },
  { path: 'raw/source.md', text: '# 来源' },
];
describe('知识库阅读模型', () => {
  it('解析跨目录双链、来源和缺失目标', () => {
    const result = buildWikiSnapshot(files);
    expect(
      result.links.filter((link) => link.from === 'gen/alpha.md').map((link) => link.to),
    ).toEqual(['gen/nested/beta.md', 'raw/source.md', null]);
    expect(result.pages.find((page) => page.path === 'gen/alpha.md')?.title).toBe('Alpha');
  });
  it('重名目标不随意选择，越界路径和外部网址不解析', () => {
    const paths = ['gen/a/x.md', 'gen/b/x.md'];
    expect(resolveWikiLink('x', 'gen/index.md', paths)).toBeNull();
    expect(resolveWikiLink('../../secret', 'gen/index.md', paths)).toBeNull();
    expect(resolveWikiLink('https://localhost/x', 'gen/index.md', paths)).toBeNull();
  });
  it('代码中的双链不成为边，也不改写代码内容', () => {
    const text = '```md\n[[alpha]]\n```\n`[[alpha]]`\n[[alpha|阅读]]';
    const result = buildWikiSnapshot([...files, { path: 'gen/code.md', text }]);
    expect(result.links.filter((link) => link.from === 'gen/code.md')).toHaveLength(1);
    expect(wikiMarkdown(text)).toContain('`[[alpha]]`');
    expect(wikiMarkdown(text)).toContain('[阅读](alpha)');
  });
});

it('引用式链接和按既有约定书写的来源路径进入关系索引', () => {
  const snapshot = buildWikiSnapshot([
    { path: 'gen/a.md', text: '[来源][source]\n\n[source]: ../raw/source.md\n另见 `raw/other.md`' },
    { path: 'raw/source.md', text: 'one' },
    { path: 'raw/other.md', text: 'two' },
  ]);
  expect(snapshot.links.filter((link) => link.from === 'gen/a.md').map((link) => link.to)).toEqual([
    'raw/source.md',
    'raw/other.md',
  ]);
});

it('引用定义只来自正文，支持完整、折叠和简写引用', () => {
  const files = [
    {
      path: 'gen/a.md',
      text: '[完整][b] [b][] [b] [fake]\n\n[b]: beta.md\n\n```md\n[fake]: hidden.md\n```',
    },
    { path: 'gen/beta.md', text: '' },
    { path: 'gen/hidden.md', text: '' },
  ];
  const result = buildWikiSnapshot(files);
  expect(result.links.map((link) => link.to)).toEqual([
    'gen/beta.md',
    'gen/beta.md',
    'gen/beta.md',
  ]);
});
it('来源路径引用不误配同前缀文件', () => {
  const result = buildWikiSnapshot([
    { path: 'gen/a.md', text: '来源 `raw/source.md.bak`' },
    { path: 'raw/source.md', text: '' },
    { path: 'raw/source.md.bak', text: null },
  ]);
  expect(result.links.map((link) => link.to)).toEqual(['raw/source.md.bak']);
});

it('合法尖括号和平衡括号目标与正文跳转保持一致', () => {
  const result = buildWikiSnapshot([
    { path: 'gen/a.md', text: '[B](b(v2).md) [资料](<../raw/source.md>)' },
    { path: 'gen/b(v2).md', text: '' },
    { path: 'raw/source.md', text: '' },
  ]);
  expect(result.links.map((link) => link.to)).toEqual(['gen/b(v2).md', 'raw/source.md']);
});
