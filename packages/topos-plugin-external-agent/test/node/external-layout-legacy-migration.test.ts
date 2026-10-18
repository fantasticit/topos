/**
 * 旧分层数据一次性搬家（`external-layout-legacy-migration.ts`，入口 `migrate.ts`）。
 *
 * 守五条：搬得过去且字节不变；新旧并存以新为准；失败不丢数据、下次重试；有标记就不再碰；
 * 只动当前用户。读回都走现行的键构造函数与现行的事件目录，不拿搬家代码自己的算法验自己。
 */
import fs from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createAgentHomeLayout, type DocStore } from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { externalEventsDirOf } from '@/node/data-dirs.js';
import { migrateLegacyExternalLayout } from '@/node/external-layout-legacy-migration.js';
import { settleExternalLayout } from '@/node/migrate.js';
import { readExternalBinding } from '@/session-binding.js';
import { scopeKey } from '@/scope.js';
import { taskKey } from '@/task-repository.js';

const OLD_USER = 'topos.external-agent/users/k-u1';
const TASK = '{"id":"t1","directory":{"root":"/abs/old-worktrees/t1"}}';
const BINDING = JSON.stringify({
  engine: 'external',
  userId: 'u1',
  workspaceId: 'w1',
  sessionId: 's1',
  agent: 'codex',
  project: '/p',
});

let home = '';
beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'topos-external-layout-'));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

function memoryDocs(options: { failWrite?: (key: string) => boolean } = {}) {
  const map = new Map<string, string>();
  const store: DocStore = {
    read: async (key) => map.get(key) ?? null,
    write: async (key, text) => {
      if (options.failWrite?.(key) === true) {
        throw new Error('磁盘写失败');
      }
      map.set(key, text);
    },
    exists: async (key) => map.has(key),
    delete: async (key) => map.delete(key),
    list: async (prefix = '') =>
      [...map.keys()].filter((key) => key.startsWith(`${prefix}/`)).sort(),
  };
  return { map, store };
}

const layout = () => createAgentHomeLayout(home);
const legacyEvents = (user = 'u1') =>
  path.join(layout().root, 'external-agent', 'users', scopeKey(user), 'events');
const run = (
  docs: DocStore,
  extra: Partial<Parameters<typeof migrateLegacyExternalLayout>[0]> = {},
) => migrateLegacyExternalLayout({ docs, layout: layout(), userId: 'u1', ...extra });

function seedEvents(dir: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
}

describe('旧分层文档与事件目录搬进新落点', () => {
  it('任务与绑定按现行键可读、字节不变，旧键清空，事件目录整体搬走并留下标记', async () => {
    const { map, store } = memoryDocs();
    map.set(`${OLD_USER}/tasks/t1.json`, TASK);
    map.set(`${OLD_USER}/workspaces/k-w1/sessions/k-s1.json`, BINDING);
    seedEvents(legacyEvents(), { 't1/events-00000.jsonl': '{"a":1}\n' });

    const outcome = await run(store);

    expect(outcome).toMatchObject({ state: 'done', moved: 3, kept: 0 });
    expect(await store.read(taskKey('t1', 'u1'))).toBe(TASK);
    expect(
      await readExternalBinding(store, 's1', { userId: 'u1', workspaceId: 'w1' }),
    ).toMatchObject({
      sessionId: 's1',
      agent: 'codex',
    });
    expect([...map.keys()].filter((key) => key.startsWith('topos.external-agent/'))).toEqual([]);
    const moved = path.join(externalEventsDirOf(layout(), 'u1'), 't1', 'events-00000.jsonl');
    expect(fs.readFileSync(moved, 'utf8')).toBe('{"a":1}\n');
    expect(fs.existsSync(legacyEvents())).toBe(false);
  });

  it('没有旧数据：什么都不做，也不留标记', async () => {
    const { map, store } = memoryDocs();

    expect(await run(store)).toEqual({ state: 'none' });
    expect(map.size).toBe(0);
  });

  it('新旧并存以新为准：内容不同的新文档不被覆盖，旧的原样留着；内容相同的旧文档清掉', async () => {
    const { map, store } = memoryDocs();
    map.set(`${OLD_USER}/tasks/t1.json`, 'OLD');
    map.set(`${OLD_USER}/tasks/t2.json`, 'SAME');
    map.set(taskKey('t1', 'u1'), 'NEW');
    map.set(taskKey('t2', 'u1'), 'SAME');
    seedEvents(legacyEvents(), { 't1/e.jsonl': 'OLD-EVENT', 't2/e.jsonl': 'ONLY-OLD' });
    seedEvents(externalEventsDirOf(layout(), 'u1'), { 't1/e.jsonl': 'NEW-EVENT' });

    const outcome = await run(store);

    expect(outcome).toMatchObject({ state: 'done', kept: 2 });
    expect(map.get(taskKey('t1', 'u1'))).toBe('NEW');
    expect(map.get(`${OLD_USER}/tasks/t1.json`)).toBe('OLD');
    expect(map.has(`${OLD_USER}/tasks/t2.json`)).toBe(false);
    const target = externalEventsDirOf(layout(), 'u1');
    expect(fs.readFileSync(path.join(target, 't1', 'e.jsonl'), 'utf8')).toBe('NEW-EVENT');
    expect(fs.readFileSync(path.join(target, 't2', 'e.jsonl'), 'utf8')).toBe('ONLY-OLD');
    expect(fs.readFileSync(path.join(legacyEvents(), 't1', 'e.jsonl'), 'utf8')).toBe('OLD-EVENT');
  });

  it('文档写失败：旧文档还在、不写标记，修好之后下次整体补齐', async () => {
    let broken = true;
    const { map, store } = memoryDocs({ failWrite: (key) => broken && key.endsWith('t2.json') });
    map.set(`${OLD_USER}/tasks/t1.json`, 'A');
    map.set(`${OLD_USER}/tasks/t2.json`, 'B');

    const first = await run(store);

    expect(first).toMatchObject({ state: 'partial', moved: 1, failed: 1 });
    expect(map.get(`${OLD_USER}/tasks/t2.json`)).toBe('B');
    expect([...map.keys()].some((key) => key.endsWith('legacy-layout-migrated.json'))).toBe(false);
    broken = false;

    const second = await run(store);

    expect(second).toMatchObject({ state: 'done' });
    expect(map.get(taskKey('t2', 'u1'))).toBe('B');
    expect(map.get(taskKey('t1', 'u1'))).toBe('A');
  });

  it('事件目录搬不动：旧目录原样还在、不写标记，下次重试补齐', async () => {
    const { map, store } = memoryDocs();
    seedEvents(legacyEvents(), { 't1/e.jsonl': 'E' });
    let broken = true;
    const flaky = {
      ...fs,
      renameSync: (from: fs.PathLike, to: fs.PathLike) => {
        if (broken) {
          throw Object.assign(new Error('被占用'), { code: 'EBUSY' });
        }
        fs.renameSync(from, to);
      },
    };

    const first = await run(store, { fs: flaky });

    expect(first).toMatchObject({ state: 'partial', failed: 1 });
    expect(fs.readFileSync(path.join(legacyEvents(), 't1', 'e.jsonl'), 'utf8')).toBe('E');
    expect(map.size).toBe(0);
    broken = false;

    expect(await run(store, { fs: flaky })).toMatchObject({ state: 'done' });
    expect(
      fs.readFileSync(path.join(externalEventsDirOf(layout(), 'u1'), 't1', 'e.jsonl'), 'utf8'),
    ).toBe('E');
  });

  it('有标记就不再碰：之后冒出来的旧文档原样留着', async () => {
    const { map, store } = memoryDocs();
    map.set(`${OLD_USER}/tasks/t1.json`, 'A');
    await run(store);
    map.set(`${OLD_USER}/tasks/late.json`, 'LATE');

    expect(await run(store)).toEqual({ state: 'already' });
    expect(map.get(`${OLD_USER}/tasks/late.json`)).toBe('LATE');
  });

  it('只动当前用户：别的用户的旧文档与旧事件目录不碰', async () => {
    const { map, store } = memoryDocs();
    map.set('topos.external-agent/users/k-u2/tasks/t9.json', 'OTHER');
    map.set(`${OLD_USER}/tasks/t1.json`, 'MINE');
    seedEvents(legacyEvents('u2'), { 't9/e.jsonl': 'OTHER-EVENT' });

    await run(store);

    expect(map.get('topos.external-agent/users/k-u2/tasks/t9.json')).toBe('OTHER');
    expect(fs.existsSync(path.join(legacyEvents('u2'), 't9', 'e.jsonl'))).toBe(true);
  });
});

describe('迁移入口 settleExternalLayout', () => {
  it('同一份存储上同一用户共享一次结果；部分失败不被记住，下次重新跑', async () => {
    let broken = true;
    const { map, store } = memoryDocs({ failWrite: () => broken });
    map.set(`${OLD_USER}/tasks/t1.json`, 'A');
    const input = { docs: store, layout: layout(), userId: 'u1' };

    const [a, b] = await Promise.all([settleExternalLayout(input), settleExternalLayout(input)]);
    expect(a).toBe(b);
    expect(a.state).toBe('partial');
    broken = false;

    expect((await settleExternalLayout(input)).state).toBe('done');
    expect(map.get(taskKey('t1', 'u1'))).toBe('A');
  });
});
