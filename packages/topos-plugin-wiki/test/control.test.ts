import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { PluginControlContext } from '@topos/plugin-node-api';
import { afterEach, describe, expect, it } from 'vitest';

import { handleWiki, readWikiSnapshot } from '@/control.js';

const roots: string[] = [];

async function workspaceRoot(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-wiki-control-'));
  roots.push(root);
  return root;
}

function contextOf(root: string): PluginControlContext {
  return {
    home: root,
    workspace: {
      rootOf: async () => root,
      deleteFile: async () => undefined,
      renameFile: async () => '',
    },
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('知识库控制贡献', () => {
  it('区分未初始化，扫描文本与二进制，并解析页面链接', async () => {
    const root = await workspaceRoot();
    expect(await readWikiSnapshot(root)).toMatchObject({ initialized: false, pages: [] });
    await mkdir(path.join(root, 'wiki/gen'), { recursive: true });
    await mkdir(path.join(root, 'wiki/raw'), { recursive: true });
    await writeFile(path.join(root, 'wiki/gen/alpha.md'), '# Alpha\n[[beta]]');
    await writeFile(path.join(root, 'wiki/raw/image.png'), new Uint8Array([0, 1, 2]));

    expect(
      await handleWiki(contextOf(root), 'wiki.snapshot', { workspaceId: 'one' }),
    ).toMatchObject({
      initialized: true,
      pages: [
        { path: 'gen/alpha.md', text: '# Alpha\n[[beta]]' },
        { path: 'raw/image.png', text: null },
      ],
      links: [{ to: null }],
    });
  });

  it('拒绝符号链接与超过文本上限的知识库', async () => {
    const linked = await workspaceRoot();
    await mkdir(path.join(linked, 'wiki'), { recursive: true });
    await symlink(linked, path.join(linked, 'wiki/outside'));
    await expect(readWikiSnapshot(linked)).rejects.toHaveProperty('code', 'WIKI_SYMLINK');

    const oversized = await workspaceRoot();
    await mkdir(path.join(oversized, 'wiki/raw'), { recursive: true });
    await writeFile(path.join(oversized, 'wiki/raw/large.md'), 'x'.repeat(8 * 1024 * 1024 + 1));
    await expect(readWikiSnapshot(oversized)).rejects.toHaveProperty('code', 'WIKI_READ_LIMIT');
  });

  it('宿主没提供工作区端口时明确降级', async () => {
    await expect(
      handleWiki({ home: '/tmp' }, 'wiki.snapshot', { workspaceId: 'one' }),
    ).rejects.toHaveProperty('code', 'WIKI_WORKSPACE_UNAVAILABLE');
  });
});
