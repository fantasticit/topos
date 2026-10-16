import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProcessContext, mutateSystemConfig, type ProcessContext } from '@topos/core';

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

  it('缓存目录在数据根之下，不在任何工作区里', () => {
    expect(path.relative(home, documentRenderCacheRoot(home))).toBe(
      path.join('cache', 'document-render'),
    );
  });
});
