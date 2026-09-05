import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  assertPersistableApprovalRule,
  createApprovalRuleStore,
  readEffectiveApprovalSettings,
  writeApprovalSettings,
} from '@/security/approval-store';
import { createLocalDocStore } from '@/store/local/doc-store';

const roots: string[] = [];

function barrier() {
  let release = () => {};
  const reached = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { reached, release };
}

afterEach(() => {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

describe('security/approval-store', () => {
  it('通配规则仍经过结构化校验，不能以正则、无限模式或假指纹扩权', () => {
    const rule = {
      id: 'patterns',
      enabled: true,
      effect: 'allow',
      scope: 'workspace',
      createdAt: new Date().toISOString(),
      matcher: {
        kind: 'command-pattern',
        shell: 'bash',
        cwd: '/workspace',
        sandboxMode: 'danger-full-access',
        patterns: ['git status *'],
      },
    } as const;
    const options = { allowHighRiskPersistentGrants: false, runtimeCriticalRoots: [] };
    expect(() => assertPersistableApprovalRule(rule, options)).not.toThrow();
    for (const patterns of [
      [],
      ['*'],
      ['git*'],
      ['^git .*'],
      ['git status *; rm *'],
      Array.from({ length: 33 }, () => 'git status *'),
    ]) {
      expect(() =>
        assertPersistableApprovalRule({ ...rule, matcher: { ...rule.matcher, patterns } }, options),
      ).toThrow(TypeError);
    }
  });
  it.each(['delete', 'save'] as const)('命中统计与 %s 交错时不能写回旧授权', async (action) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-approval-revoke-'));
    roots.push(root);
    const firstDocs = createLocalDocStore({ root });
    const secondDocs = createLocalDocStore({ root });
    const writing = barrier();
    const resume = barrier();
    const competing = barrier();
    const first = createApprovalRuleStore({
      ...firstDocs,
      async write(key, raw) {
        if (JSON.parse(raw).matchCount === 1) {
          writing.release();
          await resume.reached;
        }
        await firstDocs.write(key, raw);
      },
    });
    const second = createApprovalRuleStore({
      ...secondDocs,
      async write(key, raw) {
        await secondDocs.write(key, raw);
        competing.release();
      },
      async delete(key) {
        const deleted = await secondDocs.delete(key);
        competing.release();
        return deleted;
      },
      runExclusive(key, operation) {
        competing.release();
        return secondDocs.runExclusive!(key, operation);
      },
    });
    const rule = {
      id: 'revoked',
      effect: 'allow',
      scope: 'workspace',
      enabled: true,
      createdAt: '2026-09-05T00:00:00.000Z',
      matcher: { kind: 'path', root: path.join(root, 'target'), access: 'write' },
    } as const;
    await first.save(rule);
    const hit = first.recordHit('revoked');
    await writing.reached;
    const removal =
      action === 'delete' ? second.delete('revoked') : second.save({ ...rule, enabled: false });
    await competing.reached;
    resume.release();
    await hit;
    await removal;
    expect(await second.list()).toEqual(action === 'delete' ? [] : [{ ...rule, enabled: false }]);
  });

  it('高风险开关只开放有上限的授权，根目录与运行时关键数据始终禁止', () => {
    const base = {
      id: 'rule-1',
      effect: 'allow',
      scope: 'workspace',
      enabled: true,
      createdAt: '2026-09-04T00:00:00.000Z',
    } as const;

    expect(() =>
      assertPersistableApprovalRule(
        { ...base, matcher: { kind: 'bulk-delete', root: 'C:\\workspace\\tmp', maxCount: 10 } },
        { allowHighRiskPersistentGrants: false, runtimeCriticalRoots: [] },
      ),
    ).toThrow(/高风险/);
    expect(() =>
      assertPersistableApprovalRule(
        { ...base, matcher: { kind: 'path', root: 'C:\\', access: 'write' } },
        { allowHighRiskPersistentGrants: true, runtimeCriticalRoots: [] },
      ),
    ).toThrow(/根目录/);
    expect(() =>
      assertPersistableApprovalRule(
        { ...base, matcher: { kind: 'path', root: 'C:\\topos\\users', access: 'write' } },
        {
          allowHighRiskPersistentGrants: true,
          runtimeCriticalRoots: ['C:\\topos\\users'],
        },
      ),
    ).toThrow(/关键数据/);
    expect(() =>
      assertPersistableApprovalRule(
        { ...base, matcher: { kind: 'quota', resource: 'tokens', max: 50_000 } },
        { allowHighRiskPersistentGrants: true, runtimeCriticalRoots: [] },
      ),
    ).not.toThrow();
  });

  it('持久化边界拒绝未知或字段不完整的结构化匹配器', () => {
    const base = {
      id: 'rule-invalid',
      effect: 'allow',
      scope: 'workspace',
      enabled: true,
      createdAt: '2026-09-04T00:00:00.000Z',
    } as const;
    const options = { allowHighRiskPersistentGrants: true, runtimeCriticalRoots: [] };

    expect(() =>
      assertPersistableApprovalRule(
        {
          ...base,
          matcher: {
            kind: 'command',
            shell: 'bash',
            cwd: 'C:\\work',
            sandboxMode: 'danger-full-access',
            commandHash: '*',
          },
        } as never,
        options,
      ),
    ).toThrow(/SHA-256/);
    expect(() =>
      assertPersistableApprovalRule(
        {
          ...base,
          matcher: { kind: 'network', protocol: 'https', host: 'api.test', port: 70_000 },
        } as never,
        options,
      ),
    ).toThrow(/端口/);
    expect(() =>
      assertPersistableApprovalRule(
        { ...base, matcher: { kind: 'future-matcher', value: '*' } } as never,
        options,
      ),
    ).toThrow(/匹配器/);
  });

  it('缺省为标准模式、关闭高风险长期授权并保留90天，工作区可覆盖模式', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-approval-settings-'));
    roots.push(root);
    const userDocs = createLocalDocStore({ root: path.join(root, 'user') });
    const workspaceDocs = createLocalDocStore({ root: path.join(root, 'workspace') });

    expect(await readEffectiveApprovalSettings(userDocs, workspaceDocs)).toEqual({
      mode: 'standard',
      modeSource: 'user-default',
      allowHighRiskPersistentGrants: false,
      auditRetentionDays: 90,
    });

    await writeApprovalSettings(userDocs, {
      mode: 'strict',
      allowHighRiskPersistentGrants: true,
      auditRetentionDays: 120,
    });
    await writeApprovalSettings(userDocs, { allowHighRiskPersistentGrants: false });
    await writeApprovalSettings(workspaceDocs, { mode: 'autonomous' });

    expect(await readEffectiveApprovalSettings(userDocs, workspaceDocs)).toEqual({
      mode: 'autonomous',
      modeSource: 'workspace-override',
      allowHighRiskPersistentGrants: false,
      auditRetentionDays: 120,
    });
  });

  it('每条长期规则独占一个原子文档，重开后不会互相覆盖', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-approval-rules-'));
    roots.push(root);
    const docs = createLocalDocStore({ root });
    const store = createApprovalRuleStore(docs);
    const base = {
      effect: 'allow',
      scope: 'workspace',
      enabled: true,
      createdAt: '2026-09-04T00:00:00.000Z',
    } as const;

    await Promise.all([
      store.save({
        ...base,
        id: 'path-write',
        matcher: { kind: 'path', root: 'C:\\workspace\\reports', access: 'write' },
      }),
      store.save({
        ...base,
        id: 'network-api',
        matcher: { kind: 'network', protocol: 'https', host: 'api.test', port: 443 },
      }),
    ]);

    expect((await createApprovalRuleStore(docs).list()).map((rule) => rule.id).sort()).toEqual([
      'network-api',
      'path-write',
    ]);
    expect(await docs.list('rules')).toEqual(['rules/network-api.json', 'rules/path-write.json']);

    const hit = await store.recordHit('path-write', '2026-09-04T12:00:00.000Z');
    expect(hit).toMatchObject({ matchCount: 1, lastMatchedAt: '2026-09-04T12:00:00.000Z' });
  });
});
