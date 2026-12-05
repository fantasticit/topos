import { describe, expect, it } from 'vitest';

import type { DocKey, DocStore } from '@topos/core';

import { createProcessGrantLedger, PROCESS_GRANT_LEDGER_KEY } from '@/node/process-grant-ledger.js';
import type { ProcessExecutableGrantV1 } from '@/node/process-policy-broker.js';

function memoryDocs(): DocStore {
  const entries = new Map<DocKey, string>();
  let queue: Promise<void> = Promise.resolve();
  return {
    read: async (key) => entries.get(key) ?? null,
    write: async (key, contents) => void entries.set(key, contents),
    exists: async (key) => entries.has(key),
    delete: async (key) => entries.delete(key),
    list: async () => [...entries.keys()],
    runExclusive: (_key, task) => {
      const result = queue.then(task, task);
      queue = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
}

const DIGEST = `sha256:${'a'.repeat(64)}` as const;
const BINARY_DIGEST = `sha256:${'b'.repeat(64)}` as const;
const grant: ProcessExecutableGrantV1 = {
  version: 1,
  plugin: { id: 'fixture.process', packageDigest: DIGEST },
  capability: 'process',
  requestId: 'worker',
  executableId: 'server',
  executable: { source: 'system', path: '/usr/local/bin/fixture-server', sha256: BINARY_DIGEST },
  permissions: {
    args: { fixedPrefixes: [['serve']], allowTrailing: true, maxCount: 3, maxBytes: 32 },
    env: { inheritKeys: ['PATH'], literalKeys: ['MODE'], secretSlots: ['api-token'] },
    cwd: { kinds: ['plugin-data'] },
    network: true,
    gui: false,
    signals: ['terminate'],
    readyDeadlineMs: 5_000,
    health: 'process',
    restart: { maxAttempts: 1, windowMs: 60_000 },
  },
  revision: 1,
  auditedAt: '2026-10-06T00:00:00.000Z',
};
const { revision: _revision, auditedAt: _auditedAt, ...draft } = grant;
void _revision;
void _auditedAt;

describe('process grant ledger', () => {
  it('经 DocStore 持久化并可由新实例读回；文档不含调用期敏感值', async () => {
    const docs = memoryDocs();
    const issued = await createProcessGrantLedger(
      docs,
      () => new Date('2026-10-06T00:00:00.000Z'),
    ).issue(draft, 0);
    expect(await createProcessGrantLedger(docs).find(grant)).toEqual(issued);
    const raw = await docs.read(PROCESS_GRANT_LEDGER_KEY);
    expect(raw).not.toContain('actual-secret-value');
    expect(raw).not.toContain('stdin payload');
    expect(JSON.parse(raw ?? '{}')).toMatchObject({ version: 1, revision: 1, grants: [issued] });
  });

  it('撤权后精确 grant 消失且 ledger revision 递增', async () => {
    const docs = memoryDocs();
    const ledger = createProcessGrantLedger(docs);
    await ledger.issue(draft, 0);
    await expect(ledger.issue(draft, 0)).rejects.toThrow('revision');
    await expect(ledger.issue(draft, 1)).rejects.toThrow('重复授权');
    await ledger.revoke(grant);
    expect(await ledger.find(grant)).toBeUndefined();
    expect(JSON.parse((await docs.read(PROCESS_GRANT_LEDGER_KEY)) ?? '{}').revision).toBe(2);
  });

  it('CAS 对账整份文档 revision；其他 grant 写入后旧 revision 不得继续发权', async () => {
    const docs = memoryDocs();
    const ledger = createProcessGrantLedger(docs);
    await ledger.issue(draft, 0);
    const other = { ...draft, executableId: 'helper' };

    await expect(ledger.issue(other, 0)).rejects.toThrow('revision');
    await expect(ledger.issue(other, 1)).resolves.toMatchObject({ revision: 2 });
  });

  it('文档损坏或带未知字段时 fail-closed，不把 grant 当成有效授权', async () => {
    const docs = memoryDocs();
    await docs.write(
      PROCESS_GRANT_LEDGER_KEY,
      JSON.stringify({ version: 1, revision: 1, grants: [grant], extra: true }),
    );
    await expect(createProcessGrantLedger(docs).find(grant)).rejects.toThrow('授权账本');
  });

  it('读取时拒绝重复 identity 与伪造 auditedAt', async () => {
    const duplicateDocs = memoryDocs();
    await duplicateDocs.write(
      PROCESS_GRANT_LEDGER_KEY,
      JSON.stringify({
        version: 1,
        revision: 2,
        grants: [grant, { ...grant, revision: 2 }],
      }),
    );
    await expect(createProcessGrantLedger(duplicateDocs).find(grant)).rejects.toThrow('授权账本');

    const auditDocs = memoryDocs();
    await auditDocs.write(
      PROCESS_GRANT_LEDGER_KEY,
      JSON.stringify({
        version: 1,
        revision: 1,
        grants: [{ ...grant, auditedAt: 'not-a-date' }],
      }),
    );
    await expect(createProcessGrantLedger(auditDocs).find(grant)).rejects.toThrow('授权账本');
  });

  it('写入时严格拒绝 permissions 内未知字段，敏感调用值无法夹带落盘', async () => {
    const docs = memoryDocs();
    const poisoned = {
      ...grant,
      permissions: {
        ...grant.permissions,
        env: { ...grant.permissions.env, secretValue: 'actual-secret-value' },
        stdio: 'stdin payload',
      },
    };
    const { revision: _poisonedRevision, auditedAt: _poisonedAudit, ...poisonedDraft } = poisoned;
    void _poisonedRevision;
    void _poisonedAudit;
    await expect(createProcessGrantLedger(docs).issue(poisonedDraft, 0)).rejects.toThrow(
      '未知字段',
    );
    expect(await docs.read(PROCESS_GRANT_LEDGER_KEY)).toBeNull();
  });

  it('缺 runExclusive 时构造即 fail-closed', () => {
    const docs = memoryDocs();
    const withoutExclusive = { ...docs, runExclusive: undefined } as unknown as DocStore;
    expect(() => createProcessGrantLedger(withoutExclusive)).toThrow('runExclusive');
  });
});

describe('入口绑定的授权查找与撤销', () => {
  const NEWER = `sha256:${'c'.repeat(64)}` as const;
  const CURRENT = `sha256:${'d'.repeat(64)}` as const;
  const current = { ...grant, plugin: { ...grant.plugin, packageDigest: CURRENT } };

  async function twoPackages() {
    const ledger = createProcessGrantLedger(memoryDocs());
    await ledger.issue(draft, 0);
    const newer = await ledger.issue(
      { ...draft, plugin: { ...draft.plugin, packageDigest: NEWER } },
      1,
    );
    return { ledger, newer };
  }

  it('不看插件包摘要，同一插件、请求、程序下取最新签发的那条', async () => {
    const { ledger, newer } = await twoPackages();

    expect(await ledger.find(current, 'entry')).toEqual(newer);
    expect(await ledger.withGrant(current, async (found) => found, 'entry')).toEqual(newer);
  });

  it('内容绑定仍按包摘要精确匹配', async () => {
    const { ledger } = await twoPackages();

    expect(await ledger.find(current)).toBeUndefined();
    expect(await ledger.withGrant(current, async (found) => found)).toBeUndefined();
  });

  it('撤销覆盖所有包摘要下的同名授权，别的程序不受影响', async () => {
    const { ledger, newer } = await twoPackages();
    const other = await ledger.issue({ ...draft, executableId: 'helper' }, 2);

    await ledger.revoke(current, 'entry');

    expect(await ledger.find(grant)).toBeUndefined();
    expect(await ledger.find(newer)).toBeUndefined();
    expect(await ledger.find(other)).toEqual(other);
  });
});
