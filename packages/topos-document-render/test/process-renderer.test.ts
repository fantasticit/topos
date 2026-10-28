import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  createProcessContext,
  mutateSystemConfig,
  type ProcessContext,
  type ProcessRunner,
  type SandboxSeam,
} from '@topos/core';

import {
  configuredSofficePath,
  createProcessDocumentRenderer,
  DOCUMENT_RENDER_CONFIG_KEY,
  documentRenderCacheRoot,
} from '@/process-renderer.js';

let home = '';

async function configure(sofficePath: string): Promise<void> {
  await mutateSystemConfig(context.docs, async (system) => ({
    config: {
      ...system,
      extensions: { ...(system.extensions ?? {}), [DOCUMENT_RENDER_CONFIG_KEY]: { sofficePath } },
    },
    result: undefined,
  }));
}
let context: ProcessContext;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-process-renderer-'));
  context = createProcessContext({ home, homedir: home });
});

afterEach(async () => {
  context.dispose();
  await rm(home, { recursive: true, force: true });
});

describe('createProcessDocumentRenderer', () => {
  it('macOS 系统字体接线改变缓存签名，不复用旧环境的 PDF', async () => {
    await configure(process.execPath);
    const runner: ProcessRunner = {
      run: async () => ({
        exitCode: 0,
        stdout: 'LibreOffice 26.8.1.2 abc',
        stderr: '',
        timedOut: false,
        outputTruncated: false,
      }),
    };
    const sandbox: SandboxSeam = {
      confine: (argv) => ({
        backend: 'fake',
        argv,
        enforcement: 'full',
        denialSignatures: [],
        runnerFailureRules: [],
      }),
    };
    const facts = { home, homedir: home, docs: context.docs, runner, sandbox };
    const old = await createProcessDocumentRenderer(facts, { platform: 'linux' }).status();
    const current = await createProcessDocumentRenderer(facts, { platform: 'darwin' }).status();
    expect(old.available).toBe(true);
    expect(current.available).toBe(true);
    if (!old.available || !current.available) {
      throw new Error('测试用转换器未就绪');
    }
    expect(current.cacheSignature).not.toBe(old.cacheSignature);
  });
  it('用户字体目录增加文件后，同一渲染器的缓存签名立即变化', async () => {
    await configure(process.execPath);
    const runner: ProcessRunner = {
      run: async () => ({
        exitCode: 0,
        stdout: 'LibreOffice 26.8.1.2 abc',
        stderr: '',
        timedOut: false,
        outputTruncated: false,
      }),
    };
    const sandbox: SandboxSeam = {
      confine: (argv) => ({
        backend: 'fake',
        argv,
        enforcement: 'full',
        denialSignatures: [],
        runnerFailureRules: [],
      }),
    };
    const renderer = createProcessDocumentRenderer(
      { home, homedir: home, docs: context.docs, runner, sandbox },
      { platform: 'darwin' },
    );
    const before = await renderer.status();
    const fonts = path.join(home, 'Library', 'Fonts');
    await mkdir(fonts, { recursive: true });
    const font = path.join(fonts, 'new-font.ttf');
    await writeFile(font, new Uint8Array([1, 2, 3]));
    const after = await renderer.status();
    expect(before.available && after.available && before.cacheSignature).not.toBe(
      after.available ? after.cacheSignature : undefined,
    );
    await writeFile(font, new Uint8Array([4, 5, 6, 7]));
    const replaced = await renderer.status();
    expect(after.available && replaced.available && after.cacheSignature).not.toBe(
      replaced.available ? replaced.cacheSignature : undefined,
    );
    await rm(font);
    const removed = await renderer.status();
    expect(replaced.available && removed.available && replaced.cacheSignature).not.toBe(
      removed.available ? removed.cacheSignature : undefined,
    );
  });
  it('显式路径从用户级 config.json 的扩展命名空间读', async () => {
    expect(await configuredSofficePath(context.docs)).toBeUndefined();
    await configure('/nowhere/soffice');
    expect(await configuredSofficePath(context.docs)).toBe('/nowhere/soffice');
  });

  it('配置的路径无效时状态为 configured-invalid，不回退到别处', async () => {
    await configure(path.join(home, 'missing'));
    const renderer = createProcessDocumentRenderer(
      { home, homedir: home, docs: context.docs, runner: context.runner, sandbox: context.sandbox },
      { platform: 'linux', env: { PATH: '' } },
    );
    const status = await renderer.status();

    expect(status.available ? 'available' : status.reason).toBe('configured-invalid');
  });

  it('用户配置文件读不出来时报「配置无法读取」，不回退自动查找；状态句里有确切的文件位置', async () => {
    // 内容损坏的 config.json 由 core 隔离并按空配置处理（`readSystemConfig`）；这里要的是
    // 「读本身失败」那一档（权限、I/O），用一个读即抛的存储模拟。
    const unreadable = {
      ...context.docs,
      read: async () => {
        throw new Error('EACCES');
      },
    } as typeof context.docs;
    const renderer = createProcessDocumentRenderer(
      { home, homedir: home, docs: unreadable, runner: context.runner, sandbox: context.sandbox },
      { platform: 'linux', env: { PATH: '' } },
    );
    const status = await renderer.status();

    expect(status.available ? 'available' : status.reason).toBe('configured-invalid');
    expect(status.available ? '' : status.message).toContain(path.join(home, 'config.json'));
    expect(status.available ? undefined : status.detail).not.toBeUndefined();
  });

  it('缓存目录在数据根之下，不在任何工作区里', () => {
    expect(path.relative(home, documentRenderCacheRoot(home))).toBe(
      path.join('cache', 'document-render'),
    );
  });
});
