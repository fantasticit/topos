import { generateKeyPairSync, sign } from 'node:crypto';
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

  it('bundled catalog 被观察之前完成 pre-discovery bootstrap', async () => {
    const order: string[] = [];
    const options = {
      beforeDiscovery: async () => {
        order.push('proof');
      },
    } as Parameters<typeof startPluginRuntimeHost>[0];
    Object.defineProperty(options, 'bundled', {
      get() {
        order.push('bundled');
        return undefined;
      },
    });

    const runtime = await startPluginRuntimeHost(options);

    expect(order).toEqual(['proof', 'bundled']);
    await runtime.revoke();
  });

  it('pre-discovery bootstrap 失败时不读取 bundled catalog', async () => {
    let observed = 0;
    const options = {
      beforeDiscovery: vi.fn(async () => {
        throw new Error('proof invalid');
      }),
    } as Parameters<typeof startPluginRuntimeHost>[0];
    Object.defineProperty(options, 'bundled', {
      get() {
        observed += 1;
        return undefined;
      },
    });

    await expect(startPluginRuntimeHost(options)).rejects.toThrow('proof invalid');
    expect(options.beforeDiscovery).toHaveBeenCalledTimes(1);
    expect(observed).toBe(0);
  });

  it('平台 store 路径从 bundled 三件套建 authority，并在插件发现前持久导入 proof', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-ownership-store-wire-'));
    const bundledRoot = path.join(root, 'bundled');
    const compatRoot = path.join(bundledRoot, 'compat');
    await mkdir(compatRoot, { recursive: true });
    await writeFile(
      path.join(bundledRoot, 'plugin-catalog.json'),
      JSON.stringify({ version: 1, profile: 'fixture', entries: [] }),
    );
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
      legacyOwnership: { store },
    });

    expect(await store.lastSeq('claims-v1')).toBe(1);
    expect(runtime.catalog).toEqual([]);
    expect(runtime.diagnostics).toEqual([]);
    await runtime.revoke();
    process.dispose();
  });
});
