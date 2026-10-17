/**
 * 配置页的三个 control（S-DR-02）：读（路径 + 状态）、写用户级 `config.json` 里的 LibreOffice
 * 路径、重新检测；以及就绪自报那一个 control。
 *
 * 真存储（本地 DocStore）+ 替身文件系统（「那里有没有可执行文件」由用例决定）+ 替身渲染器。
 * 判的是落盘的结构与答复的类别，不判措辞。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { readSystemConfig, writeSystemConfig, type DocStore } from '@topos/core';
import { createLocalDocStore } from '@core/store/local/doc-store';
import type { PluginControlContext } from '@topos/plugin-node-api';

import { DOCUMENT_RENDER_CONFIG_KEY } from '@/runtime.js';
import { createReadinessHandler } from '@/readiness.js';
import { createRendererSource } from '@/renderer-source.js';
import {
  SETTINGS_READ_METHOD,
  SETTINGS_REDETECT_METHOD,
  SETTINGS_SAVE_METHOD,
} from '@/settings.js';
import { createSettingsControlHandler } from '@/settings-control.js';

import { fakeRenderer, type FakeRenderer } from './support/context.js';

const EXECUTABLE = '/opt/lo/program/soffice';

let root: string;
let docs: DocStore;
let renderer: FakeRenderer;
let handle: ReturnType<typeof createSettingsControlHandler>;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'topos-render-settings-'));
  docs = createLocalDocStore({ root });
  renderer = fakeRenderer();
  handle = createSettingsControlHandler(
    createRendererSource(() => renderer),
    {
      isExecutable: (file) => file === EXECUTABLE,
      isAbsolute: (file) => file.startsWith('/'),
    },
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const contextOf = (store: DocStore | undefined): PluginControlContext =>
  ({ home: root, ...(store === undefined ? {} : { runtime: { docs: store } }) }) as never;

async function section(): Promise<unknown> {
  return (await readSystemConfig(docs)).extensions?.[DOCUMENT_RENDER_CONFIG_KEY];
}

describe('读', () => {
  it('没配置时答自动查找（null），不带问题；状态取自本插件的渲染器，不带排障细节', async () => {
    const view = await handle(contextOf(docs), SETTINGS_READ_METHOD, {});

    expect(view.executablePath).toBeNull();
    expect(view.problem).toBeUndefined();
    expect(view.status).toEqual(await renderer.status());
    expect(view.minimumVersion).toMatch(/^\d+\.\d+$/u);
  });

  it('渲染器不可用时状态带类别，排障细节（detail）不出插件', async () => {
    renderer = fakeRenderer({
      status: { available: false, reason: 'cannot-run', message: '无法启动。', detail: 'EPERM' },
    });
    const status = (await handle(contextOf(docs), SETTINGS_READ_METHOD, {})).status;

    expect(status).toEqual({ available: false, reason: 'cannot-run', message: '无法启动。' });
  });

  it('已保存的路径无效时如实标出是哪一种问题', async () => {
    for (const [saved, problem] of [
      ['/missing/soffice', 'not-executable'],
      ['relative/soffice', 'not-absolute'],
    ] as const) {
      await writeSystemConfig(docs, {
        ...(await readSystemConfig(docs)),
        extensions: { [DOCUMENT_RENDER_CONFIG_KEY]: { sofficePath: saved } },
      });
      expect(await handle(contextOf(docs), SETTINGS_READ_METHOD, {})).toMatchObject({
        executablePath: saved,
        problem,
      });
    }
  });

  it('宿主没给配置存储时报错，而不是答一个假的「自动查找」', async () => {
    await expect(handle(contextOf(undefined), SETTINGS_READ_METHOD, {})).rejects.toMatchObject({
      code: 'DOCUMENT_RENDER_CONFIG_UNAVAILABLE',
    });
  });
});

describe('写', () => {
  it('有效的完整路径写进本插件的命名空间，同命名空间与别的扩展里的其它键原样保留', async () => {
    await writeSystemConfig(docs, {
      ...(await readSystemConfig(docs)),
      extensions: {
        [DOCUMENT_RENDER_CONFIG_KEY]: { other: 1 },
        'topos.someone-else': { keep: true },
      },
    });
    const result = await handle(contextOf(docs), SETTINGS_SAVE_METHOD, {
      executablePath: `  ${EXECUTABLE}  `,
    });

    expect(result.executablePath).toBe(EXECUTABLE);
    expect(result.rejected).toBeUndefined();
    expect(await section()).toEqual({ other: 1, sofficePath: EXECUTABLE });
    // 落盘后丢掉渲染器的探测缓存：下一次状态（卡片、运行装配）即按新路径探测。
    expect(renderer.refreshes).toBe(1);
    expect((await readSystemConfig(docs)).extensions?.['topos.someone-else']).toEqual({
      keep: true,
    });
  });

  it('相对路径与不可执行的路径不落盘，答复说明原因且保留原值', async () => {
    await handle(contextOf(docs), SETTINGS_SAVE_METHOD, { executablePath: EXECUTABLE });
    for (const [wanted, rejected] of [
      ['relative/soffice', 'not-absolute'],
      ['/missing/soffice', 'not-executable'],
    ] as const) {
      expect(
        await handle(contextOf(docs), SETTINGS_SAVE_METHOD, { executablePath: wanted }),
      ).toMatchObject({ executablePath: EXECUTABLE, rejected });
      expect(await section()).toEqual({ sofficePath: EXECUTABLE });
    }
    expect(renderer.refreshes).toBe(1);
  });

  it('清空（null 或空白）删除该项；命名空间里别无他物时连命名空间一起删', async () => {
    await handle(contextOf(docs), SETTINGS_SAVE_METHOD, { executablePath: EXECUTABLE });
    expect(
      (await handle(contextOf(docs), SETTINGS_SAVE_METHOD, { executablePath: '  ' }))
        .executablePath,
    ).toBeNull();
    expect(await section()).toBeUndefined();

    await writeSystemConfig(docs, {
      ...(await readSystemConfig(docs)),
      extensions: { [DOCUMENT_RENDER_CONFIG_KEY]: { other: 1, sofficePath: EXECUTABLE } },
    });
    await handle(contextOf(docs), SETTINGS_SAVE_METHOD, { executablePath: null });
    expect(await section()).toEqual({ other: 1 });
  });

  it('入参类型不对时拒收', async () => {
    await expect(
      handle(contextOf(docs), SETTINGS_SAVE_METHOD, { executablePath: 42 }),
    ).rejects.toMatchObject({ code: 'INVALID_PARAMS' });
  });
});

describe('重新检测', () => {
  it('丢掉探测缓存后重读状态', async () => {
    const view = await handle(contextOf(docs), SETTINGS_REDETECT_METHOD, {});

    expect(renderer.refreshes).toBe(1);
    expect(view.status).toEqual(await renderer.status());
  });

  it('未声明的方法拒收', async () => {
    await expect(handle(contextOf(docs), 'document-render.other', {})).rejects.toMatchObject({
      code: 'METHOD_NOT_FOUND',
    });
  });
});

describe('就绪自报', () => {
  it('可用 → ready；不可用 → 带渲染器给用户的那句话', async () => {
    expect(
      await createReadinessHandler(createRendererSource(() => renderer))(contextOf(docs)),
    ).toEqual({ ready: true });
    const missing = fakeRenderer({
      status: { available: false, reason: 'not-installed', message: '尚未找到。' },
    });
    expect(
      await createReadinessHandler(createRendererSource(() => missing))(contextOf(docs)),
    ).toEqual({ ready: false, needsConfig: '尚未找到。' });
  });

  it('拿不到进程上下文 → 抛出（平台按「不知道」处理），不答一个假的就绪', async () => {
    await expect(
      createReadinessHandler(createRendererSource(() => renderer))(contextOf(undefined)),
    ).rejects.toMatchObject({ code: 'DOCUMENT_RENDER_STATUS_UNAVAILABLE' });
  });
});
