import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ControlError } from '@topos/core/plugin-control';
import type { LoadedExpertPackage } from '@topos/core';
import { createAgentHomeLayout, createProcessContext, openWorkspaceContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { handleSkillControl } from '@/control.js';
import { USER_SKILLS_DIRNAME } from '@/source.js';

import { makeTarGz } from './support/archive.js';

const scratch: string[] = [];

afterEach(async () => {
  await Promise.all(scratch.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function homeOf(): Promise<string> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-skill-control-'));
  scratch.push(home);
  return home;
}

/** 用户级技能目录：只经平台布局取得。 */
function userSkillsOf(home: string, userId: string): string {
  return createAgentHomeLayout(home).user(userId).dataDir(USER_SKILLS_DIRNAME);
}

const ARCHIVE = makeTarGz([{ name: 'SKILL.md', contents: '# 画图\n照这个画。\n' }]);

describe('技能插件控制面', () => {
  it('上传压缩包仅预览不安装，明确确认后创建副本，放弃预览清理自有暂存', async () => {
    const home = await homeOf();
    const runtime = createProcessContext({ home });
    const context = { home, runtime, userId: 'u1' };
    try {
      const upload = (await handleSkillControl(context, 'skill.archive-upload.begin', {
        name: 'charts.tar.gz',
        size: ARCHIVE.length,
      })) as { uploadId: string };
      await handleSkillControl(context, 'skill.archive-upload.append', {
        uploadId: upload.uploadId,
        index: 0,
        bytes: ARCHIVE.toString('base64'),
      });
      const preview = (await handleSkillControl(context, 'skill.archive-upload.preview', {
        uploadId: upload.uploadId,
      })) as { previewId: string; items: { resource: Record<string, unknown> }[] };
      expect(await readdir(userSkillsOf(home, 'u1')).catch(() => [])).toEqual([]);
      const copy = await handleSkillControl(context, 'skill.copy.create', {
        previewId: preview.previewId,
        resource: preview.items[0]?.resource,
        operationId: 'archive-copy',
        name: 'charts',
        displayName: '本地方法',
        scope: { kind: 'user' },
      });
      expect(copy).toMatchObject({ name: 'charts' });
      expect(
        await readFile(path.join(userSkillsOf(home, 'u1'), 'charts', 'SKILL.md'), 'utf8'),
      ).toBe('# 画图\n照这个画。\n');
      await handleSkillControl(context, 'skill.import.discard', { previewId: preview.previewId });
      expect(
        await readdir(path.join(runtime.layout.user('u1').dataDir('skill-catalog'), 'imports')),
      ).toEqual([]);
    } finally {
      runtime.dispose();
    }
  });
  it('压缩包安装到用户级技能目录并剥掉文件名中的路径段', async () => {
    const home = await homeOf();
    const result = await handleSkillControl({ home }, 'skill.install-archive', {
      name: '../../charts.tar.gz',
      bytes: ARCHIVE.toString('base64'),
    });

    expect(result).toEqual({ installed: ['charts'] });
    expect(
      await readFile(path.join(userSkillsOf(home, 'local'), 'charts', 'SKILL.md'), 'utf8'),
    ).toContain('照这个画');
  });

  it('分块上传大压缩包后仍能安装，且完成后清除暂存会话', async () => {
    const home = await homeOf();
    const first = await handleSkillControl({ home }, 'skill.archive-upload.begin', {
      name: 'charts.tar.gz',
      force: false,
      size: ARCHIVE.byteLength,
    });
    const uploadId = (first as { uploadId: string }).uploadId;
    const split = Math.floor(ARCHIVE.byteLength / 2);
    await handleSkillControl({ home }, 'skill.archive-upload.append', {
      uploadId,
      index: 0,
      bytes: ARCHIVE.subarray(0, split).toString('base64'),
    });
    await handleSkillControl({ home }, 'skill.archive-upload.append', {
      uploadId,
      index: 1,
      bytes: ARCHIVE.subarray(split).toString('base64'),
    });

    await expect(
      handleSkillControl({ home }, 'skill.archive-upload.finish', { uploadId }),
    ).resolves.toEqual({ installed: ['charts'] });
    expect(
      await readFile(path.join(userSkillsOf(home, 'local'), 'charts', 'SKILL.md'), 'utf8'),
    ).toContain('照这个画');
    await expect(
      handleSkillControl({ home }, 'skill.archive-upload.finish', { uploadId }),
    ).rejects.toThrow();
  });

  it('分块上传失败后可取消并清理，用户不能完成他人的会话', async () => {
    const home = await homeOf();
    const first = await handleSkillControl({ home, userId: 'u1' }, 'skill.archive-upload.begin', {
      name: 'charts.tar.gz',
      size: ARCHIVE.byteLength,
    });
    const uploadId = (first as { uploadId: string }).uploadId;
    await expect(
      handleSkillControl({ home, userId: 'u2' }, 'skill.archive-upload.finish', { uploadId }),
    ).rejects.toThrow();
    await handleSkillControl({ home, userId: 'u1' }, 'skill.archive-upload.abort', { uploadId });
    await expect(
      handleSkillControl({ home, userId: 'u1' }, 'skill.archive-upload.finish', { uploadId }),
    ).rejects.toThrow();
    expect(await readdir(userSkillsOf(home, 'u1')).catch(() => [])).toEqual([]);
  });

  it('拒绝超过安装上限的压缩包，不创建上传会话', async () => {
    const home = await homeOf();
    await expect(
      handleSkillControl({ home }, 'skill.archive-upload.begin', {
        name: 'charts.zip',
        size: 256 * 1024 * 1024 + 1,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    expect(await readdir(userSkillsOf(home, 'local')).catch(() => [])).toEqual([]);
  });

  it('不支持的后缀由插件控制面按参数非法拒绝，且不创建技能目录', async () => {
    const home = await homeOf();
    const error = await handleSkillControl({ home }, 'skill.install-archive', {
      name: 'charts.rar',
      bytes: ARCHIVE.toString('base64'),
    }).then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(ControlError);
    expect((error as ControlError).code).toBe('INVALID_PARAMS');
    expect((error as ControlError).rpcCode).toBe(-32602);
    expect((error as Error).message).toMatch(/\.tar\.gz/u);
    expect(await readdir(userSkillsOf(home, 'local')).catch(() => [])).toEqual([]);
  });

  it('本机路径安装与显式覆盖都由插件兑现', async () => {
    const home = await homeOf();
    const source = path.join(await homeOf(), 'charts');
    await mkdir(source);
    await writeFile(path.join(source, 'SKILL.md'), '# 图表\n');

    await expect(
      handleSkillControl({ home }, 'skill.install-dir', { source, force: false }),
    ).resolves.toEqual({ installed: ['charts'] });
    await expect(
      handleSkillControl({ home }, 'skill.install-dir', { source, force: true }),
    ).resolves.toEqual({ installed: ['charts'] });
  });

  it('目录安装拒绝压缩包文件和不存在的路径', async () => {
    const home = await homeOf();
    const archive = path.join(await homeOf(), 'charts.tar.gz');
    await writeFile(archive, ARCHIVE);
    for (const source of [archive, path.join(home, 'missing')]) {
      await expect(
        handleSkillControl({ home }, 'skill.install-dir', { source }),
      ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
    }
    expect(await readdir(userSkillsOf(home, 'local')).catch(() => [])).toEqual([]);
  });

  it('列表、读取、写入与删除都由插件控制面兑现', async () => {
    const home = await homeOf();
    const userSkill = path.join(userSkillsOf(home, 'u1'), '用户技能');
    await mkdir(userSkill, { recursive: true });
    await writeFile(path.join(userSkill, 'SKILL.md'), '# 用户正文', 'utf8');
    const runtime = createProcessContext({ home });
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    const context = {
      home,
      workspace: {
        rootOf: async () => workspace.scope.root,
        contextOf: async () => workspace,
        deleteFile: async () => undefined,
        renameFile: async () => '',
      },
    };
    try {
      const scope = { workspaceId: 'w1' };
      await handleSkillControl(context, 'skill.write', {
        ...scope,
        name: '自建技能',
        body: '---\ndescription: 工作区说明\n---\n正文',
      });
      const listed = (await handleSkillControl(context, 'skill.list', scope)) as readonly {
        name: string;
        description?: string;
        origin?: string;
        removable?: boolean;
      }[];
      expect(listed.find((row) => row.name === '自建技能')).toMatchObject({
        description: '工作区说明',
        origin: 'workspace',
        removable: true,
      });
      expect(listed.find((row) => row.name === '用户技能')).toMatchObject({
        origin: 'user',
        removable: true,
      });
      expect(listed.find((row) => row.name === 'humanizer')).toEqual(
        expect.objectContaining({ name: 'humanizer', description: expect.any(String) }),
      );
      expect(listed.find((row) => row.name === 'humanizer')).not.toHaveProperty('removable', true);
      await expect(
        handleSkillControl(context, 'skill.read', { ...scope, name: 'humanizer' }),
      ).resolves.toMatchObject({ body: expect.stringContaining('name: humanizer') });
      await expect(
        handleSkillControl(context, 'skill.read', { ...scope, name: '自建技能' }),
      ).resolves.toMatchObject({ body: expect.stringContaining('正文') });
      await handleSkillControl(context, 'skill.remove', { ...scope, name: '自建技能' });
      expect(
        await readdir(path.join(workspace.scope.dir, USER_SKILLS_DIRNAME)).catch(() => []),
      ).not.toContain('自建技能');
      await expect(
        handleSkillControl(context, 'skill.remove', { ...scope, name: 'humanizer' }),
      ).rejects.toMatchObject({ code: 'ASSET_NOT_REMOVABLE' });
    } finally {
      workspace.dispose();
      runtime.dispose();
    }
  });

  it('工作区同名技能覆盖用户级与内置技能', async () => {
    const home = await homeOf();
    const runtime = createProcessContext({ home });
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    const context = {
      home,
      workspace: {
        rootOf: async () => workspace.scope.root,
        contextOf: async () => workspace,
        deleteFile: async () => undefined,
        renameFile: async () => '',
      },
    };
    try {
      await handleSkillControl(context, 'skill.write', {
        workspaceId: 'w1',
        name: 'humanizer',
        body: '这个工作区特制的',
      });
      await expect(
        handleSkillControl(context, 'skill.read', { workspaceId: 'w1', name: 'humanizer' }),
      ).resolves.toEqual({ name: 'humanizer', body: '这个工作区特制的' });
    } finally {
      workspace.dispose();
      runtime.dispose();
    }
  });

  it('休眠清单只统计专家包 manifest 声明的技能，并保留提供方命名空间', async () => {
    const home = await homeOf();
    const declared = path.join(home, 'expert', 'skills', 'product-playbook');
    const undeclared = path.join(home, 'expert', 'skills', 'undeclared-extra');
    await mkdir(declared, { recursive: true });
    await mkdir(undeclared, { recursive: true });
    await writeFile(path.join(declared, 'SKILL.md'), '# 声明过的', 'utf8');
    await writeFile(path.join(undeclared, 'SKILL.md'), '# 没声明的', 'utf8');
    const pkg = {
      root: path.join(home, 'expert'),
      manifest: {
        id: 'fixture-expert',
        source: path.join(home, 'expert', 'expert.json'),
        extensions: {
          '@topos/plugin-skill': { directories: ['skills/product-playbook'] },
        },
      },
    } as unknown as LoadedExpertPackage;

    await expect(
      handleSkillControl(
        { home, expertPackages: { list: async () => [pkg] } },
        'skill.dormant',
        {},
      ),
    ).resolves.toEqual({
      count: 1,
      names: ['fixture-expert/product-playbook'],
    });
  });
});
