import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createProcessContext } from '@topos/core';
import { afterEach, expect, it } from 'vitest';
import { handleSkillControl } from '@/control.js';
import { makeTarGz, makeZip } from '@test/support/archive.js';

const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) {
    await dispose();
  }
});

async function setup() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'skill-import-limits-'));
  const runtime = createProcessContext({ home });
  disposals.push(async () => {
    runtime.dispose();
    await rm(home, { recursive: true, force: true });
  });
  const call = (method: string, params: Record<string, unknown>) =>
    handleSkillControl({ home, runtime, userId: 'u1' }, method, params);
  const before = await call('skill.local.list', { scope: 'user' });
  return { home, runtime, call, before };
}

const entries = [
  { name: 'guide/SKILL.md', contents: '# guide\n' },
  ...Array.from({ length: 2001 }, (_, index) => ({
    name: `guide/assets/part-${String(index)}.txt`,
    contents: `resource-${String(index)}`,
  })),
];
interface Preview {
  previewId: string;
  items: { resource: Record<string, unknown> }[];
}

async function upload(env: Awaited<ReturnType<typeof setup>>, name: string, bytes: Buffer) {
  const { uploadId } = (await env.call('skill.archive-upload.begin', {
    name,
    size: bytes.length,
  })) as { uploadId: string };
  await env.call('skill.archive-upload.append', {
    uploadId,
    index: 0,
    bytes: bytes.toString('base64'),
  });
  return env.call('skill.archive-upload.preview', { uploadId }) as Promise<Preview>;
}

it.each(['directory', 'zip', 'tgz', 'catalog'])(
  '%s 经公开入口导入超过旧数量限制的完整资源，预览不安装，确认保留末尾文件',
  async (kind) => {
    const env = await setup();
    let preview: Preview;
    if (kind === 'zip' || kind === 'tgz') {
      const bytes = kind === 'zip' ? makeZip(entries) : makeTarGz(entries);
      preview = await upload(env, `guide.${kind}`, bytes);
    } else {
      const source = path.join(env.home, 'input');
      await mkdir(path.join(source, 'guide', 'assets'), { recursive: true });
      await Promise.all(
        entries.map((entry) => writeFile(path.join(source, entry.name), entry.contents)),
      );
      if (kind === 'catalog') {
        await writeFile(
          path.join(source, 'catalog.json'),
          JSON.stringify({
            version: 1,
            id: 'fixture',
            title: '测试目录',
            entries: [
              {
                id: 'guide',
                name: 'guide',
                displayName: '测试技能',
                directory: 'guide',
                categories: [],
              },
            ],
          }),
        );
      }
      preview = (await env.call('skill.import.preview', {
        source: kind === 'catalog' ? source : path.join(source, 'guide'),
      })) as Preview;
    }
    const listed = await env.call('skill.local.list', { scope: 'user' });
    expect(listed).toEqual(env.before);
    expect(preview.items).toHaveLength(1);
    const copied = (await env.call('skill.copy.create', {
      previewId: preview.previewId,
      resource: preview.items[0]!.resource,
      name: 'imported-guide',
      displayName: '测试导入技能',
      operationId: 'import-complete',
      scope: { kind: 'user' },
    })) as { resource: Record<string, unknown> };
    expect(await env.call('skill.document.read', { resource: copied.resource })).toMatchObject({
      body: '# guide\n',
    });
    expect(
      await readFile(
        path.join(
          env.runtime.layout.user('u1').dataDir('skills'),
          'imported-guide/assets/part-2000.txt',
        ),
        'utf8',
      ),
    ).toBe('resource-2000');
  },
);

it('超过 20,000 项的压缩包仍拒绝，且不创建本地技能', async () => {
  const env = await setup();
  const oversized = makeZip(
    Array.from({ length: 20_001 }, (_, index) => ({ name: `file-${String(index)}` })),
  );
  await expect(upload(env, 'oversized.zip', oversized)).rejects.toMatchObject({
    code: 'SKILL_IMPORT_INVALID',
  });
  expect(await env.call('skill.local.list', { scope: 'user' })).toEqual(env.before);
});
