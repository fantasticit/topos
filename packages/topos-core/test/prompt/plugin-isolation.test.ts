import { describe, expect, it } from 'vitest';

import { CORE_ORIGIN, createPromptSource } from '@/prompt';

import { createFakePromptFs } from './support';

const section = (id: string, body = id) => `---\nid: ${id}\norder: 60\n---\n${body}`;

describe('插件提示词按所有者隔离', () => {
  it('坏 frontmatter 只剔除该所有者的全部目录，健康插件与核心继续装配', async () => {
    const fs = createFakePromptFs({
      '/core/safety.md': '---\nid: safety\norder: 40\n---\n核心约束',
      '/bad/broken.md': '---\nid: bad.broken\norder: nope\n---\n坏正文',
      '/bad-extra/valid.md': section('bad.valid'),
      '/good/valid.md': section('good.valid'),
    });
    const source = createPromptSource({
      fs,
      isolatePluginErrors: true,
      dirs: [
        { dir: '/core', origin: CORE_ORIGIN },
        { dir: '/bad', origin: { kind: 'plugin', plugin: 'bad' }, thirdParty: true },
        { dir: '/bad-extra', origin: { kind: 'plugin', plugin: 'bad' }, thirdParty: true },
        { dir: '/good', origin: { kind: 'plugin', plugin: 'good' }, thirdParty: true },
      ],
    });

    const assembled = await source.assemble();

    expect(assembled.sections.map(({ id }) => id)).toEqual(['safety', 'good.valid']);
    expect(assembled.issues).toMatchObject([
      { owner: 'bad', code: 'INVALID_ORDER', phase: 'load', sources: ['/bad', '/bad-extra'] },
    ]);
  });

  it.each([
    ['UNKNOWN_FLAG', '---\nid: bad.entry\norder: 60\nwhen: missing\n---\n正文'],
    ['MISSING_VAR', section('bad.entry', '{{missing}}')],
    ['DUPLICATE_SECTION_ID', section('bad.entry')],
  ])('装配阶段 %s 同样按 owner 剔除，不丢弃核心与健康插件', async (code, broken) => {
    const source = createPromptSource({
      fs: createFakePromptFs({
        '/core/safety.md': '---\nid: safety\norder: 40\n---\n核心约束',
        '/bad/entry.md': broken,
        '/bad-other/entry.md': section(code === 'DUPLICATE_SECTION_ID' ? 'bad.entry' : 'bad.other'),
        '/good/entry.md': section('good.entry'),
      }),
      isolatePluginErrors: true,
      dirs: [
        { dir: '/core', origin: CORE_ORIGIN },
        { dir: '/bad', origin: { kind: 'plugin', plugin: 'bad' } },
        { dir: '/bad-other', origin: { kind: 'plugin', plugin: 'bad' } },
        { dir: '/good', origin: { kind: 'plugin', plugin: 'good' } },
      ],
    });
    const assembled = await source.assemble();
    expect(assembled.sections.map(({ id }) => id)).toEqual(['safety', 'good.entry']);
    expect(assembled.issues).toMatchObject([{ owner: 'bad', code, phase: 'assemble' }]);
  });

  it('坏目录不形成永久成功缓存，修复后下一次装配恢复且清除问题', async () => {
    const fs = createFakePromptFs({
      '/core/safety.md': '---\nid: safety\norder: 40\n---\n核心约束',
      '/bad/entry.md': '损坏的 frontmatter',
    });
    const source = createPromptSource({
      fs,
      isolatePluginErrors: true,
      dirs: [
        { dir: '/core', origin: CORE_ORIGIN },
        { dir: '/bad', origin: { kind: 'plugin', plugin: 'bad' }, thirdParty: true },
      ],
    });
    expect((await source.assemble()).issues).toHaveLength(1);
    fs.write('/bad/entry.md', section('bad.entry'));
    const recovered = await source.assemble();
    expect(recovered.sections.map(({ id }) => id)).toEqual(['safety', 'bad.entry']);
    expect(recovered.issues).toEqual([]);
  });
});

describe('提示词隔离不弱化核心契约', () => {
  it.each([
    ['INVALID_ORDER', '---\nid: safety\norder: no\n---\n核心约束'],
    ['UNKNOWN_FLAG', '---\nid: safety\norder: 40\nwhen: missing\n---\n核心约束'],
    ['MISSING_VAR', '---\nid: safety\norder: 40\n---\n{{missing}}'],
  ])('核心或宿主的 %s 继续阻断装配', async (code, body) => {
    const source = createPromptSource({
      fs: createFakePromptFs({ '/core/safety.md': body, '/good/entry.md': section('good.entry') }),
      isolatePluginErrors: true,
      dirs: [
        { dir: '/core', origin: CORE_ORIGIN },
        { dir: '/good', origin: { kind: 'plugin', plugin: 'good' } },
      ],
    });
    await expect(source.assemble()).rejects.toMatchObject({ code });
  });

  it('插件与核心重名只剔除插件；两插件重名同时剔除，不按目录顺序选赢家', async () => {
    const fs = createFakePromptFs({
      '/core/safety.md': '---\nid: safety\norder: 40\n---\n核心约束',
      '/bad/safety.md': section('safety'),
      '/first/entry.md': section('shared.entry'),
      '/second/entry.md': section('shared.entry'),
      '/healthy/entry.md': section('healthy.entry'),
    });
    for (const owners of [
      ['bad', 'first', 'second', 'healthy'],
      ['healthy', 'second', 'first', 'bad'],
    ]) {
      const source = createPromptSource({
        fs,
        isolatePluginErrors: true,
        dirs: [
          { dir: '/core', origin: CORE_ORIGIN },
          ...owners.map((owner) => ({
            dir: `/${owner}`,
            origin: { kind: 'plugin' as const, plugin: owner },
          })),
        ],
      });
      const assembled = await source.assemble();
      expect(assembled.sections.map(({ id }) => id)).toEqual(['safety', 'healthy.entry']);
      expect(assembled.issues?.map(({ owner }) => owner).sort()).toEqual([
        'bad',
        'first',
        'second',
      ]);
    }
  });

  it('合法条件关闭不插值缺变量；更换上下文后可恢复，不把装配失败永久缓存', async () => {
    const source = createPromptSource({
      fs: createFakePromptFs({
        '/core/safety.md': '---\nid: safety\norder: 40\n---\n核心约束',
        '/plugin/entry.md': '---\nid: plugin.entry\norder: 60\nwhen: enabled\n---\n{{value}}',
      }),
      isolatePluginErrors: true,
      dirs: [
        { dir: '/core', origin: CORE_ORIGIN },
        { dir: '/plugin', origin: { kind: 'plugin', plugin: 'plugin' } },
      ],
    });
    expect((await source.assemble({ flags: { enabled: false } })).issues).toEqual([]);
    expect((await source.assemble({ flags: { enabled: true } })).issues).toMatchObject([
      { code: 'MISSING_VAR' },
    ]);
    const restored = await source.assemble({
      flags: { enabled: true },
      vars: { value: '本轮变量' },
    });
    expect(restored.issues).toEqual([]);
    expect(restored.text).toContain('本轮变量');
  });
});
