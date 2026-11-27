import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { parseToposPluginManifest } from '@topos/plugin-contract';
import type { PluginRegistrar, RegistrationHandle } from '@topos/plugin-node-api';

import plugin from '@/plugin.js';
import {
  DOCUMENT_RENDER_SETTINGS_METHODS,
  DOCUMENT_RENDER_SETTINGS_SURFACE,
  READINESS_METHOD,
} from '@/settings.js';
import { RENDER_DOCUMENT_TOOL_NAME } from '@/tool.js';
import { DOCUMENT_RENDER_WARMUP_SERVICE } from '@/warmup.js';

async function registered() {
  const register = vi.fn<PluginRegistrar['register']>(
    () =>
      ({
        plugin: { id: 'fixture', version: '1.0.0', generation: 1 },
        scope: { kind: 'process', id: 'fixture', epoch: 0 },
        contributionKind: 'tool',
        contributionId: RENDER_DOCUMENT_TOOL_NAME,
        revoke: vi.fn(),
      }) satisfies RegistrationHandle,
  );
  await plugin.activate({ manifest: { declares: {} }, register } as unknown as PluginRegistrar);
  return register.mock.calls;
}

async function manifest() {
  return parseToposPluginManifest(await readFile(path.join(process.cwd(), 'package.json'), 'utf8'));
}

describe('统一插件入口', () => {
  it('注册工具、运行贡献、配置与就绪 control、配置页、就绪预热；运行贡献不申请平台专用资源', async () => {
    const calls = await registered();

    expect(calls.map((call) => call.slice(0, 2))).toEqual([
      ['tool', RENDER_DOCUMENT_TOOL_NAME],
      ['run', 'document-render'],
      ['preview-provider', 'document-render'],
      ...DOCUMENT_RENDER_SETTINGS_METHODS.map((method) => ['control', method]),
      ['control', READINESS_METHOD],
      ['surface', DOCUMENT_RENDER_SETTINGS_SURFACE.id],
      ['background-service', DOCUMENT_RENDER_WARMUP_SERVICE],
      ['storage-maintenance', 'local-cache'],
    ]);
    expect(calls[0]?.[2]).toEqual({ toolExtension: expect.any(Function) });
    expect((calls[1]?.[2] as { platformNeeds?: unknown }).platformNeeds).toBeUndefined();
  });

  it('清单与注册一致：工具、control、就绪自报方法；没有提示词节、不依赖别的插件', async () => {
    const parsed = await manifest();
    const calls = await registered();
    const controls = calls.filter(([kind]) => kind === 'control').map(([, id]) => id);

    expect(parsed.declares.tools.map((tool) => tool.id)).toEqual([RENDER_DOCUMENT_TOOL_NAME]);
    expect(parsed.declares.controls).toEqual(controls);
    expect(parsed.declares.readiness).toEqual({ status: READINESS_METHOD });
    expect(parsed.declares.previewProviders).toEqual([{ id: 'document-render' }]);
    expect(parsed.declares.backgroundServices).toEqual([{ id: DOCUMENT_RENDER_WARMUP_SERVICE }]);
    expect(parsed.declares.storageMaintenance).toEqual([{ id: 'local-cache' }]);
    expect(parsed.declares.prompts).toEqual([]);
    expect(parsed.capability.dependencies).toEqual([]);
    expect(parsed.capability.requires).toEqual([]);
  });

  it('配置页声明在插件页（settingsPlacement: plugin），与注册的 surface 同一个 id', async () => {
    const surfaces = (await manifest()).declares.surfaces;

    expect(
      surfaces
        .filter((surface) => surface.slot === 'settings' && surface.settingsPlacement === 'plugin')
        .map((surface) => surface.id),
    ).toEqual([DOCUMENT_RENDER_SETTINGS_SURFACE.id]);
  });
});
