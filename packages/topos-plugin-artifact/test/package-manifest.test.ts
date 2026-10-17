import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

describe('产物插件清单', () => {
  it('四件工具都声明完整展示 descriptor', async () => {
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const manifest = JSON.parse(text).toposPlugin as {
      readonly declares: {
        readonly runs: readonly { readonly id: string }[];
        readonly tools: readonly {
          readonly id: string;
          readonly title?: string;
          readonly icon?: unknown;
          readonly presentation?: unknown;
        }[];
      };
    };

    expect(
      manifest.declares.tools.map((tool) => ({
        id: tool.id,
        complete:
          tool.title !== undefined && tool.icon !== undefined && tool.presentation !== undefined,
      })),
    ).toEqual([
      { id: 'artifact_draft', complete: true },
      { id: 'artifact_publish', complete: true },
      { id: 'artifact_search', complete: true },
      { id: 'artifact_read', complete: true },
      { id: 'collab_page_read', complete: true },
      { id: 'collab_page_edit', complete: true },
      { id: 'collab_file_search', complete: true },
      { id: 'collab_file_read', complete: true },
      { id: 'collab_file_write', complete: true },
    ]);
    expect(manifest.declares.runs).toEqual([{ id: 'artifact-runtime' }]);
  });
});

describe('产物插件的通用文件来源登记（U15）', () => {
  it('经平台解析器登记一份来源，三个方法都是本插件自己的 control', async () => {
    const { parseToposPluginManifest } = await import('@topos/plugin-contract');
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');

    expect(parseToposPluginManifest(text).declares.fileSources).toEqual([
      {
        id: 'library-files',
        title: '我的文件',
        list: 'library.file-list',
        read: 'library.retrieve',
        thumbnail: 'library.thumbnail',
        explain: 'library.file-explain',
        reveal: 'library.reveal',
        surface: 'library',
      },
    ]);
  });

  it('文件页由 owner 注册为最低顺序的固定一级入口', async () => {
    const { parseToposPluginManifest } = await import('@topos/plugin-contract');
    const text = await readFile(path.resolve(process.cwd(), 'package.json'), 'utf8');
    const surface = parseToposPluginManifest(text).declares.surfaces.find(
      (one) => one.id === 'library',
    );

    expect(surface).toBeDefined();
    expect(surface).toMatchObject({ navPlacement: 'primary', order: 0 });
  });
});
