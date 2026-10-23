/**
 * 外部 Agent 旧分层数据的一次性搬家。
 *
 * 来源：
 * - 文档键 `topos.external-agent/users/k-<uid>/…`，其下按工作区分支 `workspaces/k-<wsid>/…`；
 * - 任务事件目录 `<home>/external-agent/users/k-<uid>/events`。
 * 目标：
 * - 文档键 `users/<uid>/external-agent/…`（`userDataDocKey`），工作区分支改名 `by-workspace/k-<wsid>/…`；
 * - 事件目录 `layout.user(uid).dataDir('external-agent')/events`。
 * 本模块是「旧布局迁移」模块：只被同包的迁移入口 `migrate.ts` 引用，规则见 `control/rules/plugin-boundary.md`。
 *
 * 判据，用例逐条守着：
 * 1. **新的优先、绝不覆盖**：新落点已有同名文档 / 条目且内容不同，旧的原样留在原处；内容相同则旧的可以删；
 * 2. **失败不丢数据**：先写新再删旧；任何一条没搬成，旧的还在、不写标记，下次打开用户作用域整体重试；
 * 3. **有标记就不再碰**：全部处理完才写标记，之后只多一次读；
 * 4. **没有旧数据**：什么都不做、不留标记；
 * 5. **已建任务的旧工作树不动**：工作树的绝对路径写在任务记录里，记录原样搬运，路径继续指向原处。
 * 只搬当前用户自己的那一份，不枚举别的用户。
 */
import fs from 'node:fs';
import path from 'node:path';

import type { AgentHomeLayout, DocStore } from '@topos/core';

import { EXTERNAL_AGENT_NAMESPACE } from '../config.js';
import { scopeKey, userPrefix, WORKSPACE_BRANCH } from '../scope.js';
import { externalEventsDirOf } from './data-dirs.js';

export type LegacyLayoutOutcome =
  | { readonly state: 'already' }
  | { readonly state: 'none' }
  | { readonly state: 'done'; readonly moved: number; readonly kept: number }
  | {
      readonly state: 'partial';
      readonly moved: number;
      readonly kept: number;
      readonly failed: number;
    };

type FileIo = Pick<
  typeof fs,
  'existsSync' | 'lstatSync' | 'mkdirSync' | 'readdirSync' | 'renameSync' | 'rmdirSync'
>;

export interface LegacyLayoutInput {
  readonly docs: DocStore;
  readonly layout: Pick<AgentHomeLayout, 'root' | 'user'>;
  readonly userId: string;
  readonly now?: (() => number) | undefined;
  /** 文件系统接缝；用例注入它来制造失败，缺省走 `node:fs`。 */
  readonly fs?: FileIo | undefined;
}

const MARKER_NAME = 'legacy-layout-migrated.json';

/** 旧文档键前缀（不带结尾斜杠）。 */
export function legacyDocPrefixOf(userId: string): string {
  return `${EXTERNAL_AGENT_NAMESPACE}/users/${scopeKey(userId)}`;
}

/** 旧事件目录。 */
export function legacyEventsDirOf(root: string, userId: string): string {
  return path.join(root, 'external-agent', 'users', scopeKey(userId), 'events');
}

/** 旧文档键对应的新文档键；不属于这个用户的旧前缀返回 `undefined`。 */
export function newKeyOfLegacy(userId: string, legacyKey: string): string | undefined {
  const prefix = `${legacyDocPrefixOf(userId)}/`;
  if (!legacyKey.startsWith(prefix)) {
    return undefined;
  }
  const segments = legacyKey.slice(prefix.length).split('/');
  if (segments[0] === 'workspaces') {
    segments[0] = WORKSPACE_BRANCH;
  }
  return `${userPrefix(userId)}/${segments.join('/')}`;
}

type Step = 'moved' | 'kept' | 'failed';

async function moveDoc(docs: DocStore, legacyKey: string, newKey: string): Promise<Step> {
  const move = async (): Promise<Step> => {
    const raw = await docs.read(legacyKey);
    if (raw === null) {
      return 'moved';
    }
    const existing = await docs.read(newKey);
    if (existing === null) {
      await docs.write(newKey, raw);
    } else if (existing !== raw) {
      return 'kept';
    }
    await docs.delete(legacyKey);
    return 'moved';
  };
  try {
    return await (docs.runExclusive === undefined ? move() : docs.runExclusive(newKey, move));
  } catch {
    return 'failed';
  }
}

async function migrateDocs(
  input: LegacyLayoutInput,
): Promise<Record<Step, number> & { had: boolean }> {
  const tally = { moved: 0, kept: 0, failed: 0, had: false };
  let keys: readonly string[];
  try {
    keys = await input.docs.list(legacyDocPrefixOf(input.userId));
  } catch {
    return { ...tally, had: true, failed: 1 };
  }
  for (const key of keys) {
    const target = newKeyOfLegacy(input.userId, key);
    if (target === undefined) {
      continue;
    }
    tally.had = true;
    tally[await moveDoc(input.docs, key, target)] += 1;
  }
  return tally;
}

function migrateEvents(input: LegacyLayoutInput): Record<Step, number> & { had: boolean } {
  const io = input.fs ?? fs;
  const tally = { moved: 0, kept: 0, failed: 0, had: false };
  const legacyDir = legacyEventsDirOf(input.layout.root, input.userId);
  const targetDir = externalEventsDirOf(input.layout, input.userId);
  let names: string[];
  try {
    names = (io.readdirSync(legacyDir) as string[]).filter((name) => !name.startsWith('.'));
  } catch {
    return tally;
  }
  tally.had = names.length > 0;
  try {
    io.mkdirSync(targetDir, { recursive: true });
  } catch {
    return { ...tally, failed: names.length };
  }
  for (const name of names) {
    const to = path.join(targetDir, name);
    if (io.existsSync(to)) {
      tally.kept += 1;
      continue;
    }
    try {
      io.renameSync(path.join(legacyDir, name), to);
      tally.moved += 1;
    } catch (error) {
      // 别的进程已经搬走了它：算搬成。
      tally[(error as NodeJS.ErrnoException).code === 'ENOENT' ? 'moved' : 'failed'] += 1;
    }
  }
  if (tally.failed === 0 && tally.kept === 0) {
    for (const dir of [legacyDir, path.dirname(legacyDir)]) {
      try {
        io.rmdirSync(dir);
      } catch {
        // 非空或已被别人删掉：都不影响迁移已完成。
      }
    }
  }
  return tally;
}

/** 把当前用户的旧分层数据搬进平台布局下的新落点。从不抛错：没搬成的留在原处，下次重试。 */
export async function migrateLegacyExternalLayout(
  input: LegacyLayoutInput,
): Promise<LegacyLayoutOutcome> {
  const markerKey = `${userPrefix(input.userId)}/${MARKER_NAME}`;
  try {
    if ((await input.docs.read(markerKey)) !== null) {
      return { state: 'already' };
    }
  } catch {
    return { state: 'partial', moved: 0, kept: 0, failed: 1 };
  }
  const docs = await migrateDocs(input);
  const events = migrateEvents(input);
  if (!docs.had && !events.had) {
    return { state: 'none' };
  }
  const moved = docs.moved + events.moved;
  const kept = docs.kept + events.kept;
  const failed = docs.failed + events.failed;
  if (failed > 0) {
    return { state: 'partial', moved, kept, failed };
  }
  try {
    await input.docs.write(
      markerKey,
      `${JSON.stringify({ migratedAt: (input.now ?? Date.now)(), moved, kept })}\n`,
    );
  } catch {
    return { state: 'partial', moved, kept, failed: 1 };
  }
  return { state: 'done', moved, kept };
}
