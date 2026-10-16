/**
 * **「文档渲染」配置页在桌面宿主上接通了**（`topos-office-render` S-DR-02，「平台侧重做」之后）。
 *
 * 真实发行目录里的 `@topos/plugin-document-render`：
 *
 *  1. 清单声明了一个插件页配置界面（`slot: settings` + `settingsPlacement: plugin`）——平台据此
 *     在卡片上出「配置」，宿主与 App 都不认识这个插件；
 *  2. 经 `plugin.call` 保存一个可用的路径后，**卡片上的 `needsConfig` 随即消失**：配置页、就绪自报
 *     与运行装配问的是插件自己的同一个渲染器，保存即丢掉它的探测缓存；
 *  3. 相对路径被拒、不落盘，卡片照旧；「重新检测」重读状态。
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { readSystemConfig } from '@topos/core';

import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { withHost } from '@host-test/support.js';
import {
  configureSofficePath,
  DOCUMENT_RENDER_PLUGIN,
  needsConfigOf,
  writeFakeSoffice,
} from '../fixtures/document-render-host.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set([DOCUMENT_RENDER_PLUGIN]));
});

afterAll(async () => {
  await plugins?.dispose();
});

interface SettingsReply {
  readonly executablePath: string | null;
  readonly rejected?: string;
  readonly status?: { readonly available: boolean };
}

async function call(
  host: ToposHost,
  method: string,
  params: Record<string, unknown> = {},
): Promise<SettingsReply> {
  const response = await dispatchControl(host, {
    jsonrpc: '2.0',
    id: 1,
    method: 'plugin.call',
    params: { pluginId: DOCUMENT_RENDER_PLUGIN, method, params },
  });
  if (!('result' in response)) {
    throw new Error(JSON.stringify(response));
  }
  return response.result as SettingsReply;
}

async function savedPath(host: ToposHost): Promise<unknown> {
  const section = (await readSystemConfig(host.process.docs)).extensions?.['topos.document-render'];
  return (section as { readonly sofficePath?: unknown } | undefined)?.sofficePath;
}

describe('文档渲染的配置页', () => {
  it('清单声明了插件页配置界面，平台据此在卡片上出「配置」', () => {
    const entry = plugins.host.catalog.find(
      (plugin) => plugin.manifest.id === DOCUMENT_RENDER_PLUGIN,
    );
    const surfaces = entry?.manifest.declares.surfaces ?? [];

    expect(
      surfaces.filter(
        (surface) => surface.slot === 'settings' && surface.settingsPlacement === 'plugin',
      ),
    ).toHaveLength(1);
  });

  it('保存可用路径后卡片的 needsConfig 随即消失；相对路径被拒、不落盘', async () => {
    await withHost(
      async (host) => {
        const absent = path.join(host.process.home, 'absent', 'soffice');
        await configureSofficePath(host.process.docs, absent);
        expect(await needsConfigOf(host)).toBeDefined();

        const relative = await call(host, 'document-render.settings.save', {
          executablePath: 'relative/soffice',
        });
        expect(relative.rejected).toBe('not-absolute');
        expect(await savedPath(host)).toBe(absent);
        expect(await needsConfigOf(host)).toBeDefined();

        const executable = await writeFakeSoffice(host.process.home);
        const saved = await call(host, 'document-render.settings.save', {
          executablePath: executable,
        });
        expect(saved.executablePath).toBe(executable);
        expect(saved.status?.available).toBe(true);
        expect(await savedPath(host)).toBe(executable);
        expect(await needsConfigOf(host)).toBeUndefined();
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });

  it('「重新检测」丢掉探测缓存：主机事实变了，不等缓存过期即反映到配置页与卡片', async () => {
    await withHost(
      async (host) => {
        const executable = path.join(host.process.home, 'later', 'fake-soffice');
        await configureSofficePath(host.process.docs, executable);
        expect((await call(host, 'document-render.settings.read')).status?.available).toBe(false);

        // 装上之后（缓存还在 30 秒 TTL 内）：读到的仍是旧结论，重新检测才换成新的。
        await mkdir(path.dirname(executable), { recursive: true });
        await writeFakeSoffice(path.dirname(executable));
        expect((await call(host, 'document-render.settings.read')).status?.available).toBe(false);
        expect((await call(host, 'document-render.settings.redetect')).status?.available).toBe(
          true,
        );
        expect(await needsConfigOf(host)).toBeUndefined();
      },
      { pluginCatalog: plugins.host.catalog, pluginContributions: plugins.host.registry },
    );
  });
});
