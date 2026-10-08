import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  canonicalSessionEventDigest,
  createProcessContext,
  deriveMessages,
  openSessionLog,
  type SessionEvent,
} from '@topos/core';
import { registerModelVisibleEvent } from '@topos/core/extension';
import type { LegacyOwnershipCatalogPayload } from '@topos/plugin-contract';
import { describe, expect, it, vi } from 'vitest';

import {
  appendCompatMaterializedEvent,
  createLegacyOwnershipRegistry,
  createCompatMaterializationPlan,
  generateLegacyOwnershipCatalogPayload,
  prepareCompatMaterialization,
  signLegacyOwnershipCatalogPayload,
  type LegacyOwnershipProofImported,
} from '@/index.js';
import { captureCompatCapsule } from '@/compat-capsule.js';

const OWNER_ID = '@fixture/compat-owner';
const EVENT_TYPE = 'fixture.compat.message';

function program() {
  const object = (fields: Record<string, unknown>) => ({
    op: 'object',
    fields: Object.entries(fields).map(([key, value]) => ({ key, value })),
  });
  const none = { kind: 'none' };
  return {
    version: 1,
    events: [
      {
        eventType: EVENT_TYPE,
        model: {
          cases: [
            {
              when: [{ op: 'type', pointer: '/payload/text', value: 'string' }],
              then: object({
                version: { op: 'one' },
                kind: { op: 'enum', value: 'operation' },
                operation: object({
                  kind: { op: 'enum', value: 'message' },
                  role: { op: 'enum', value: 'assistant' },
                  content: {
                    op: 'array',
                    items: [
                      object({
                        kind: { op: 'enum', value: 'text' },
                        text: { op: 'copy', pointer: '/payload/text' },
                      }),
                    ],
                  },
                }),
              }),
            },
          ],
          else: none,
        },
        ui: { cases: [], else: none },
      },
    ],
  };
}

async function fixture(
  claimOverrides: {
    readonly ownerId?: string;
    readonly version?: string;
    readonly digest?: string;
  } = {},
) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-compat-materialization-'));
  const packageRoot = path.join(root, 'plugin');
  await mkdir(path.join(packageRoot, 'dist'), { recursive: true });
  await writeFile(
    path.join(packageRoot, 'dist/compat.js'),
    `export default ${JSON.stringify(program())};\n`,
  );
  const importModule = vi.fn(async () => {
    const namespace = Object.create(null) as Record<PropertyKey, unknown>;
    Object.defineProperty(namespace, 'default', { enumerable: true, value: program() });
    Object.defineProperty(namespace, Symbol.toStringTag, {
      configurable: false,
      enumerable: false,
      value: 'Module',
    });
    return namespace;
  });
  const capsule = await captureCompatCapsule(
    packageRoot,
    'dist/compat.js',
    '1.0.0',
    {
      ownerId: OWNER_ID,
      runtimeId: 'runtime-1',
    },
    importModule,
  );
  const keys = generateKeyPairSync('ed25519');
  const payload: LegacyOwnershipCatalogPayload = JSON.parse(
    generateLegacyOwnershipCatalogPayload({
      issuer: 'topos-release',
      claims: [
        {
          kind: 'event',
          id: EVENT_TYPE,
          owner: { kind: 'plugin', pluginId: claimOverrides.ownerId ?? OWNER_ID },
          compatVersion: claimOverrides.version ?? capsule.identity.version,
          compatDigest: claimOverrides.digest ?? capsule.identity.digest,
        },
      ],
    }),
  ) as LegacyOwnershipCatalogPayload;
  const proof = signLegacyOwnershipCatalogPayload(
    Buffer.from(JSON.stringify(payload)),
    'release-key',
    keys.privateKey,
  );
  const process = createProcessContext({ home: path.join(root, 'home') });
  const ownershipStore = process.storage.createEventStore<LegacyOwnershipProofImported>(
    path.join(root, 'ownership'),
  );
  const registry = createLegacyOwnershipRegistry(ownershipStore, (keyId) =>
    keyId === proof.keyId ? keys.publicKey : undefined,
  );
  await registry.import(proof);
  const sessionStore = process.storage.createEventStore<SessionEvent>(path.join(root, 'sessions'));
  return { capsule, importModule, process, registry, sessionStore };
}

describe('历史兼容持久物化', () => {
  it('只有权威 claim 与捕获 capsule 对账后才把 synthetic 事件和两类 receipt 连续落盘', async () => {
    const one = await fixture();
    const prepared = await prepareCompatMaterialization({
      ownership: one.registry,
      capsule: one.capsule,
      ownerId: OWNER_ID,
      claimedEventTypes: [EVENT_TYPE],
    });
    const log = openSessionLog({
      store: one.sessionStore,
      sessionId: 'session-1',
    });

    await appendCompatMaterializedEvent(prepared, log, {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { text: '日志正文' },
    });

    const records = await log.records();
    expect(records).toHaveLength(3);
    expect(records.map((record) => record.value.type)).toEqual([
      'extension',
      'extension',
      'extension',
    ]);
    expect(
      deriveMessages('session-1', records, {
        legacyOwnedEventTypes: new Set([EVENT_TYPE]),
      }).messages.map((message) => message.content),
    ).toEqual([[{ kind: 'text', text: '日志正文' }]]);
    one.process.dispose();
  });

  it('plan 在 target digest 不匹配时不产生任何 receipt', async () => {
    const one = await fixture();
    const prepared = await prepareCompatMaterialization({
      ownership: one.registry,
      capsule: one.capsule,
      ownerId: OWNER_ID,
      claimedEventTypes: [EVENT_TYPE],
    });
    const event = {
      type: 'extension' as const,
      extType: EVENT_TYPE,
      payload: { text: '日志正文' },
    };

    expect(() =>
      createCompatMaterializationPlan(prepared, {
        sessionId: 'session-1',
        record: { seq: 1, value: event },
        targetEventDigest: '0'.repeat(64),
      }),
    ).toThrow(/摘要/u);
    expect(
      createCompatMaterializationPlan(prepared, {
        sessionId: 'session-1',
        record: { seq: 1, value: event },
        targetEventDigest: canonicalSessionEventDigest(event),
      }).receipts,
    ).toHaveLength(2);
    one.process.dispose();
  });

  it.each([
    ['owner', { ownerId: '@fixture/other-owner' }, /owner/u],
    ['version', { version: '2.0.0' }, /capsule identity/u],
    ['digest', { digest: `sha256:${'f'.repeat(64)}` }, /capsule identity/u],
  ] as const)(
    'claim %s 不一致时在加载 capsule 前 fail-closed',
    async (_label, overrides, error) => {
      const one = await fixture(overrides);

      await expect(
        prepareCompatMaterialization({
          ownership: one.registry,
          capsule: one.capsule,
          ownerId: OWNER_ID,
          claimedEventTypes: [EVENT_TYPE],
        }),
      ).rejects.toThrow(error);
      expect(one.importModule).toHaveBeenCalledTimes(0);
      one.process.dispose();
    },
  );

  it('不能把一个 owner 捕获的 capsule 交给另一个 owner 的同摘要 claim', async () => {
    const one = await fixture({ ownerId: '@fixture/other-owner' });

    await expect(
      prepareCompatMaterialization({
        ownership: one.registry,
        capsule: one.capsule,
        ownerId: '@fixture/other-owner',
        claimedEventTypes: [EVENT_TYPE],
      }),
    ).rejects.toMatchObject({ code: 'COMPAT_OWNER_MISMATCH' });
    expect(one.importModule).toHaveBeenCalledTimes(0);
    one.process.dispose();
  });

  it('不匹配规则也持久化 model/UI 两份显式 none receipt', async () => {
    const one = await fixture();
    const prepared = await prepareCompatMaterialization({
      ownership: one.registry,
      capsule: one.capsule,
      ownerId: OWNER_ID,
      claimedEventTypes: [EVENT_TYPE],
    });
    const log = openSessionLog({ store: one.sessionStore, sessionId: 'session-none' });

    await appendCompatMaterializedEvent(prepared, log, {
      type: 'extension',
      extType: EVENT_TYPE,
      payload: { delivery: 'work' },
    });

    const records = await log.records();
    const payloads = records
      .slice(1)
      .map((record) => (record.value.type === 'extension' ? record.value.payload : {}));
    expect(payloads).toMatchObject([
      { receiptKind: 'model-projection', projection: { version: 1, kind: 'none' } },
      { receiptKind: 'ui-presentation', presentation: { version: 1, kind: 'none' } },
    ]);
    expect(
      deriveMessages('session-none', records, {
        legacyOwnedEventTypes: new Set([EVENT_TYPE]),
      }).messages,
    ).toEqual([]);
    one.process.dispose();
  });

  it('verified claim 缺 receipt 时保持 pending，live projector 没有兜底机会', async () => {
    const one = await fixture();
    const log = openSessionLog({ store: one.sessionStore, sessionId: 'session-pending' });
    const event = {
      type: 'extension' as const,
      extType: EVENT_TYPE,
      payload: { text: '日志正文' },
    };
    await log.store.append(log.streamId, [event]);
    const live = vi.fn(() => ({
      kind: 'message' as const,
      role: 'assistant' as const,
      content: [{ kind: 'text' as const, text: '日志正文' }],
    }));
    const dispose = registerModelVisibleEvent(EVENT_TYPE, live);
    try {
      const records = await log.records();
      expect(() =>
        deriveMessages('session-pending', records, {
          legacyOwnedEventTypes: new Set([EVENT_TYPE]),
        }),
      ).toThrow(/尚缺持久投影回执/u);
      expect(live).toHaveBeenCalledTimes(0);
    } finally {
      dispose();
      one.process.dispose();
    }
  });

  it('结构相同但未经捕获的 capsule 不能伪造物化来源', async () => {
    const one = await fixture();
    const forged = {
      ownerId: OWNER_ID,
      identity: one.capsule.identity,
      load: async () => ({ default: program() }),
    };

    await expect(
      prepareCompatMaterialization({
        ownership: one.registry,
        capsule: forged,
        ownerId: OWNER_ID,
        claimedEventTypes: [EVENT_TYPE],
      }),
    ).rejects.toThrow(/不可变捕获入口/u);
    one.process.dispose();
  });
});
