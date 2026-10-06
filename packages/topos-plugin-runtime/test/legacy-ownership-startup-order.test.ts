import { generateKeyPairSync, sign } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext } from '@topos/core';
import { describe, expect, it, vi } from 'vitest';

import {
  createLegacyOwnershipRegistry,
  generateLegacyOwnershipCatalogPayload,
  startFilesystemPluginRuntimeHost,
  startPluginRuntimeHost,
  type LegacyOwnershipRegistry,
  type LegacyOwnershipProofImported,
} from '@/index.js';
import { captureCompatCapsule } from '@/compat-capsule.js';

function importSnapshotInChild(specifier: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        'const loaded = await import(process.argv[1]); console.log(JSON.stringify(loaded.default));',
        specifier,
      ],
      (error, stdout) => {
        if (error !== null) {
          reject(error);
          return;
        }
        resolve({ default: JSON.parse(stdout) as unknown });
      },
    );
  });
}

describe('历史所有权启动顺序', () => {
  it('filesystem host 拒绝结构相同但未经 factory 产生的 registry', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-brand-'));
    const process = createProcessContext({ home: path.join(root, 'home') });
    const registry = createLegacyOwnershipRegistry(
      process.storage.createEventStore<LegacyOwnershipProofImported>(
        path.join(process.layout.user('local').security, 'legacy-ownership'),
      ),
      () => undefined,
    );
    expect(Object.getOwnPropertySymbols(registry)).toEqual([]);
    const fake = { ...registry } as LegacyOwnershipRegistry;

    await expect(
      startFilesystemPluginRuntimeHost({ legacyOwnership: { registry: fake } }),
    ).rejects.toThrow(/factory|registry/u);
    process.dispose();
  });

  it('installedRoot 被观察之前完成 pre-discovery bootstrap', async () => {
    const order: string[] = [];
    const options = {
      beforeInstalledDiscovery: async () => {
        order.push('proof');
      },
    } as Parameters<typeof startPluginRuntimeHost>[0];
    Object.defineProperty(options, 'installedRoot', {
      get() {
        order.push('installed');
        return undefined;
      },
    });

    const runtime = await startPluginRuntimeHost(options);

    expect(order).toEqual(['proof', 'installed']);
    await runtime.revoke();
  });

  it('pre-discovery bootstrap 失败时不读取 installed manifest', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-installed-order-'));
    const pluginRoot = path.join(root, 'fixture');
    await mkdir(pluginRoot, { recursive: true });
    await writeFile(path.join(pluginRoot, 'package.json'), '{not-json', 'utf8');
    const bootstrap = vi.fn(async () => {
      throw new Error('proof invalid');
    });

    await expect(
      startPluginRuntimeHost({ installedRoot: root, beforeInstalledDiscovery: bootstrap }),
    ).rejects.toThrow('proof invalid');
    expect(bootstrap).toHaveBeenCalledTimes(1);
  });

  it('平台 store 路径从 bundled 三件套建 authority，并在 installed discovery 前持久导入 proof', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-store-wire-'));
    const bundledRoot = path.join(root, 'bundled');
    const compatRoot = path.join(bundledRoot, 'compat');
    const installedRoot = path.join(root, 'installed');
    await mkdir(compatRoot, { recursive: true });
    await mkdir(path.join(installedRoot, 'broken'), { recursive: true });
    await writeFile(
      path.join(bundledRoot, 'plugin-catalog.json'),
      JSON.stringify({ version: 1, profile: 'fixture', entries: [] }),
    );
    await writeFile(path.join(installedRoot, 'broken', 'package.json'), '{not-json');
    const keys = generateKeyPairSync('ed25519');
    const keyId = 'release-store-wire';
    const payload = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims: [
        {
          kind: 'event',
          id: 'legacy.store-wire.event',
          owner: { kind: 'plugin', pluginId: '@fixture/store-wire' },
          compatVersion: '1.0.0',
          compatDigest: `sha256:${'d'.repeat(64)}`,
        },
      ],
    });
    await Promise.all([
      writeFile(path.join(compatRoot, 'legacy-ownership-catalog.json'), payload),
      writeFile(
        path.join(compatRoot, 'legacy-ownership-catalog.sig.json'),
        JSON.stringify({
          algorithm: 'Ed25519',
          keyId,
          signatureBase64url: sign(null, Buffer.from(payload), keys.privateKey).toString(
            'base64url',
          ),
        }),
      ),
      writeFile(
        path.join(compatRoot, 'legacy-ownership-trust-keys.json'),
        JSON.stringify({
          schema: 'topos.legacy-ownership-trust-keys',
          version: 1,
          keys: [
            {
              keyId,
              algorithm: 'Ed25519',
              publicKeyPem: keys.publicKey.export({ type: 'spki', format: 'pem' }).toString(),
            },
          ],
        }),
      ),
    ]);
    const process = createProcessContext({ home: path.join(root, 'home') });
    const store = process.storage.createEventStore<LegacyOwnershipProofImported>(
      path.join(process.layout.user('local').security, 'legacy-ownership'),
    );

    const runtime = await startFilesystemPluginRuntimeHost({
      bundledRoot,
      installedRoot,
      legacyOwnership: { store },
    });

    expect(await store.lastSeq('claims-v1')).toBe(1);
    expect(runtime.catalog).toEqual([]);
    expect(runtime.diagnostics).toEqual([
      expect.objectContaining({ code: 'PLUGIN_MANIFEST_INVALID' }),
    ]);
    await runtime.revoke();
    process.dispose();
  });

  it('未配置 legacy ownership 权威面时公共 catalog 不暴露 compat loader', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-absent-'));
    const installedRoot = path.join(root, 'installed');
    const pluginRoot = path.join(installedRoot, 'fixture');
    await mkdir(path.join(pluginRoot, 'dist'), { recursive: true });
    await writeFile(path.join(pluginRoot, 'dist/plugin.js'), 'export default { activate() {} };\n');
    await writeFile(path.join(pluginRoot, 'dist/compat.js'), 'export default { trusted: true };\n');
    await writeFile(
      path.join(pluginRoot, 'package.json'),
      JSON.stringify({
        name: '@topos/plugin-fixture',
        version: '1.0.0',
        type: 'module',
        toposPlugin: {
          protocol: '1.0',
          runtime: { entry: 'dist/plugin.js' },
          compat: {
            entry: 'dist/compat.js',
            version: '1.0.0',
            legacyEventVersions: ['1.0'],
            ownedLegacyEventTypes: ['legacy.synthetic.event'],
            ownedLegacyToolIds: [],
          },
          capability: {
            key: 'fixture',
            title: '合成能力',
            description: '验证未配置历史所有权时兼容入口保持关闭。',
            defaultEnabled: true,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        },
      }),
    );

    const runtime = await startFilesystemPluginRuntimeHost({ installedRoot });

    expect(runtime.catalog[0]?.compatArtifact).toBeDefined();
    expect(runtime.catalog[0]?.loadCompat).toBeUndefined();
    await runtime.revoke();
  });

  it('空 ownership registry 的最终 catalog 不暴露未对账 compat loader', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-empty-'));
    const installedRoot = path.join(root, 'installed');
    const pluginRoot = path.join(installedRoot, 'fixture');
    await mkdir(path.join(pluginRoot, 'dist'), { recursive: true });
    await writeFile(path.join(pluginRoot, 'dist/plugin.js'), 'export default {}\n');
    await writeFile(path.join(pluginRoot, 'dist/compat.js'), 'export default { trusted: true };\n');
    await writeFile(
      path.join(pluginRoot, 'package.json'),
      JSON.stringify({
        name: '@topos/plugin-fixture',
        version: '1.0.0',
        type: 'module',
        toposPlugin: {
          protocol: '1.0',
          runtime: { entry: 'dist/plugin.js' },
          compat: {
            entry: 'dist/compat.js',
            version: '1.0.0',
            legacyEventVersions: ['1.0'],
            ownedLegacyEventTypes: ['legacy.synthetic.event'],
            ownedLegacyToolIds: [],
          },
          capability: {
            key: 'fixture',
            title: '合成能力',
            description: '验证空所有权账本不会授权兼容入口。',
            defaultEnabled: false,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        },
      }),
    );
    const process = createProcessContext({ home: path.join(root, 'home') });
    const registry = createLegacyOwnershipRegistry(
      process.storage.createEventStore<LegacyOwnershipProofImported>(
        path.join(process.layout.user('local').security, 'legacy-ownership'),
      ),
      () => undefined,
    );

    const runtime = await startFilesystemPluginRuntimeHost({
      installedRoot,
      legacyOwnership: { registry },
    });

    expect(runtime.catalog).toEqual([
      expect.objectContaining({
        state: 'approval-required',
        code: 'PLUGIN_APPROVAL_REQUIRED',
      }),
    ]);
    expect(Reflect.ownKeys(runtime.catalog[0] ?? {})).not.toContain('loadCompat');
    expect(Object.getOwnPropertySymbols(runtime.catalog[0] ?? {})).toEqual([]);
    await runtime.revoke();
    process.dispose();
  });

  it('发行 proof 先建权，但不能越过 installed approval gate', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-wire-'));
    const bundledRoot = path.join(root, 'bundled');
    const installedRoot = path.join(root, 'installed');
    const compatRoot = path.join(bundledRoot, 'compat');
    const pluginRoot = path.join(installedRoot, 'fixture-b');
    await mkdir(compatRoot, { recursive: true });
    await mkdir(path.join(pluginRoot, 'dist'), { recursive: true });
    await writeFile(
      path.join(bundledRoot, 'plugin-catalog.json'),
      JSON.stringify({ version: 1, profile: 'fixture', entries: [] }),
    );
    await writeFile(path.join(pluginRoot, 'dist/plugin.js'), 'export default {};\n');
    await writeFile(
      path.join(pluginRoot, 'package.json'),
      JSON.stringify({
        name: '@topos/plugin-fixture-b',
        version: '1.0.0',
        type: 'module',
        toposPlugin: {
          protocol: '1.0',
          runtime: { entry: 'dist/plugin.js' },
          compat: {
            entry: 'dist/plugin.js',
            version: '1.0.0',
            legacyEventVersions: ['1.0'],
            ownedLegacyEventTypes: ['legacy.synthetic.event'],
            ownedLegacyToolIds: [],
          },
          capability: {
            key: 'fixture-b',
            title: '合成能力',
            description: '验证历史所有权对账。',
            defaultEnabled: true,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        },
      }),
    );
    const payload = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims: [
        {
          kind: 'event',
          id: 'legacy.synthetic.event',
          owner: { kind: 'plugin', pluginId: '@topos/plugin-fixture-a' },
          compatVersion: '1.0.0',
          compatDigest: 'sha256:event',
        },
      ],
    });
    const keys = generateKeyPairSync('ed25519');
    const signature = sign(null, Buffer.from(payload), keys.privateKey).toString('base64url');
    await writeFile(path.join(compatRoot, 'legacy-ownership-catalog.json'), payload);
    await writeFile(
      path.join(compatRoot, 'legacy-ownership-catalog.sig.json'),
      JSON.stringify({
        algorithm: 'Ed25519',
        keyId: 'release-key-1',
        signatureBase64url: signature,
      }),
    );
    const process = createProcessContext({ home: path.join(root, 'home') });
    const registry = createLegacyOwnershipRegistry(
      process.storage.createEventStore<LegacyOwnershipProofImported>(
        path.join(process.layout.user('local').security, 'legacy-ownership'),
      ),
      () => keys.publicKey,
    );

    const runtime = await startFilesystemPluginRuntimeHost({
      bundledRoot,
      installedRoot,
      legacyOwnership: {
        registry,
      },
    });

    expect(runtime.catalog).toEqual([
      expect.objectContaining({
        state: 'approval-required',
        code: 'PLUGIN_APPROVAL_REQUIRED',
      }),
    ]);
    expect(runtime.catalog[0]?.loadCompat).toBeUndefined();
    expect((await registry.snapshot()).claimOf('event', 'legacy.synthetic.event')?.owner).toEqual({
      kind: 'plugin',
      pluginId: '@topos/plugin-fixture-a',
    });
    await runtime.revoke();
    process.dispose();
  });

  it('同 owner/version 的 installed capsule 仍不能越过 approval gate', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-digest-wire-'));
    const bundledRoot = path.join(root, 'bundled');
    const installedRoot = path.join(root, 'installed');
    const compatRoot = path.join(bundledRoot, 'compat');
    const pluginRoot = path.join(installedRoot, 'fixture-a');
    await mkdir(compatRoot, { recursive: true });
    await mkdir(path.join(pluginRoot, 'dist'), { recursive: true });
    await writeFile(
      path.join(bundledRoot, 'plugin-catalog.json'),
      JSON.stringify({ version: 1, profile: 'fixture', entries: [] }),
    );
    await writeFile(
      path.join(pluginRoot, 'dist/plugin.js'),
      'export default { original: true };\n',
    );
    await writeFile(
      path.join(pluginRoot, 'package.json'),
      JSON.stringify({
        name: '@topos/plugin-fixture-a',
        version: '1.0.0',
        type: 'module',
        toposPlugin: {
          protocol: '1.0',
          runtime: { entry: 'dist/plugin.js' },
          compat: {
            entry: 'dist/plugin.js',
            version: '1.0.0',
            legacyEventVersions: ['1.0'],
            ownedLegacyEventTypes: ['legacy.synthetic.event'],
            ownedLegacyToolIds: [],
          },
          capability: {
            key: 'fixture-a',
            title: '合成能力',
            description: '验证兼容胶囊摘要。',
            defaultEnabled: true,
            dependencies: [],
            requires: [],
            modelSlots: [],
          },
          declares: {
            tools: [],
            prompts: [],
            controls: [],
            surfaces: [],
            appActions: [],
            events: [],
            interceptors: [],
            backgroundServices: [],
            providedSlots: [],
            consumedSlots: [],
          },
        },
      }),
    );
    const trustedDigest = (
      await captureCompatCapsule(pluginRoot, 'dist/plugin.js', '1.0.0', {
        ownerId: '@topos/plugin-fixture-a',
        runtimeId: 'proof-builder',
      })
    ).identity.digest;
    const payload = generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims: [
        {
          kind: 'event',
          id: 'legacy.synthetic.event',
          owner: { kind: 'plugin', pluginId: '@topos/plugin-fixture-a' },
          compatVersion: '1.0.0',
          compatDigest: trustedDigest,
        },
      ],
    });
    const keys = generateKeyPairSync('ed25519');
    await writeFile(path.join(compatRoot, 'legacy-ownership-catalog.json'), payload);
    await writeFile(
      path.join(compatRoot, 'legacy-ownership-catalog.sig.json'),
      JSON.stringify({
        algorithm: 'Ed25519',
        keyId: 'release-key-1',
        signatureBase64url: sign(null, Buffer.from(payload), keys.privateKey).toString('base64url'),
      }),
    );
    await writeFile(
      path.join(pluginRoot, 'dist/plugin.js'),
      'export default { replaced: true };\n',
    );
    const process = createProcessContext({ home: path.join(root, 'home') });
    const registry = createLegacyOwnershipRegistry(
      process.storage.createEventStore<LegacyOwnershipProofImported>(
        path.join(process.layout.user('local').security, 'legacy-ownership'),
      ),
      () => keys.publicKey,
    );

    const runtime = await startFilesystemPluginRuntimeHost({
      bundledRoot,
      installedRoot,
      legacyOwnership: { registry },
    });

    expect(runtime.catalog).toEqual([
      expect.objectContaining({
        state: 'approval-required',
        code: 'PLUGIN_APPROVAL_REQUIRED',
      }),
    ]);
    await runtime.revoke();
    process.dispose();

    await writeFile(
      path.join(pluginRoot, 'dist/plugin.js'),
      'export default { original: true };\n',
    );
    const snapshotProcess = createProcessContext({ home: path.join(root, 'snapshot-home') });
    const snapshotRegistry = createLegacyOwnershipRegistry(
      snapshotProcess.storage.createEventStore<LegacyOwnershipProofImported>(
        path.join(snapshotProcess.layout.user('local').security, 'legacy-ownership'),
      ),
      () => keys.publicKey,
    );
    const snapshotRuntime = await startFilesystemPluginRuntimeHost({
      bundledRoot,
      installedRoot,
      installedImportModule: importSnapshotInChild,
      legacyOwnership: { registry: snapshotRegistry },
    });
    await writeFile(
      path.join(pluginRoot, 'dist/plugin.js'),
      'export default { lateReplacement: true };\n',
    );

    expect(snapshotRuntime.catalog[0]).toMatchObject({
      state: 'approval-required',
      code: 'PLUGIN_APPROVAL_REQUIRED',
    });
    expect(snapshotRuntime.catalog[0]?.loadCompat).toBeUndefined();
    await snapshotRuntime.revoke();
    snapshotProcess.dispose();
  });
});
