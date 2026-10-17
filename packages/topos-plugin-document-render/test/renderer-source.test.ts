/**
 * 产线那一份渲染器来源：事实全部取自交来的进程上下文——配置读的是这个上下文的用户级配置，
 * 不是别处。配一个不存在的显式路径，状态就该是「路径无效」，且不回退去别处找。
 */
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createProcessContext, mutateSystemConfig, type ProcessContext } from '@topos/core';

import { createReadinessHandler } from '@/readiness.js';
import { createRendererSource } from '@/renderer-source.js';
import { DOCUMENT_RENDER_CONFIG_KEY } from '@/runtime.js';
import { createSettingsControlHandler } from '@/settings-control.js';
import { SETTINGS_READ_METHOD, SETTINGS_SAVE_METHOD } from '@/settings.js';

let home: string;
let process: ProcessContext;

beforeEach(async () => {
  home = await mkdtemp(path.join(tmpdir(), 'topos-render-source-'));
  process = createProcessContext({ home, homedir: home });
});

afterEach(async () => {
  process.dispose();
  await rm(home, { recursive: true, force: true });
});

async function configure(sofficePath: string): Promise<void> {
  await mutateSystemConfig(process.docs, (config) => ({
    config: {
      ...config,
      extensions: { ...(config.extensions ?? {}), [DOCUMENT_RENDER_CONFIG_KEY]: { sofficePath } },
    },
    result: undefined,
  }));
}

describe('产线渲染器来源', () => {
  it('读的是这个进程上下文的用户级配置：显式路径无效 → 路径无效档，不回退', async () => {
    await configure(path.join(home, 'absent', 'soffice'));
    const status = await createRendererSource().of(process).status();

    expect(status.available ? 'available' : status.reason).toBe('configured-invalid');
  });
});

describe('开发版探测接线', () => {
  it('真实配置路径的版本结果同时供就绪自报与配置页读取', async () => {
    const executable = path.join(home, 'soffice-dev');
    await writeFile(executable, '#!/bin/sh\nprintf "LibreOfficeDev 26.8.0.0.alpha0 build\\n"\n');
    await chmod(executable, 0o755);
    await configure(executable);
    const source = createRendererSource();
    const context = { home, runtime: process } as never;

    expect(await createReadinessHandler(source)(context)).toEqual({ ready: true });
    const view = await createSettingsControlHandler(source)(context, SETTINGS_READ_METHOD, {});
    expect(view.status).toEqual({
      available: true,
      version: '26.8.0.0.alpha0',
      executable,
    });
  });
});

describe('配置页保存（真文件系统）', () => {
  it('真的可执行文件收下；目录与不可执行的文件拒收、不落盘', async () => {
    const handle = createSettingsControlHandler(createRendererSource());
    const context = { home, runtime: process } as never;
    const executable = path.join(home, 'fake-soffice');
    const plain = path.join(home, 'plain-file');
    await writeFile(executable, '#!/bin/sh\n');
    await chmod(executable, 0o755);
    await writeFile(plain, 'not a program');

    expect((await handle(context, SETTINGS_SAVE_METHOD, { executablePath: home })).rejected).toBe(
      'not-executable',
    );
    expect((await handle(context, SETTINGS_SAVE_METHOD, { executablePath: plain })).rejected).toBe(
      'not-executable',
    );
    const saved = await handle(context, SETTINGS_SAVE_METHOD, { executablePath: executable });

    expect(saved.rejected).toBeUndefined();
    expect(saved.executablePath).toBe(executable);
  });
});
