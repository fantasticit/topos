/**
 * 会话级的「这一段带着谁」（开放召唤引用 `{ provider, id }`，硬切 C6-3）。
 *
 * 三种状态（没选过 / 选了某个 / 显式不带）分得开；旧形状与读不懂的文档一律按「不带」；
 * 没有任何环境变量初值（design §23.4）。
 */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { WorkspaceContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { readSessionSummon, writeSessionSummon } from '@/session-summon.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function withHost(
  env: Record<string, string>,
  run: (host: ToposHost, workspace: WorkspaceContext) => Promise<void>,
): Promise<void> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-session-summon-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env });
  try {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await host.createSession('s1', 'w1');
    await host.createSession('s2', 'w1');
    await run(host, await host.workspaceOf('w1'));
  } finally {
    host.dispose();
  }
}

async function writeDoc(
  workspace: WorkspaceContext,
  sessionId: string,
  name: string,
  raw: string,
): Promise<void> {
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.sessions, sessionId, name),
    raw,
  );
}

const PACKAGE = { provider: 'expert-package', id: 'data-analyst' } as const;
const PLUGIN = { provider: '@fixture/roster', id: 'review' } as const;

describe('会话级的「这一段带着谁」', () => {
  it('没选过即不带，环境变量不再给初值', async () => {
    await withHost({ TOPOS_TEAM: 'review' }, async (_host, workspace) => {
      expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
    });
  });

  it('写什么读回什么；改选另一位即替换，这个字段只装得下一个', async () => {
    await withHost({}, async (_host, workspace) => {
      await writeSessionSummon(workspace, 's1', PACKAGE);
      expect(await readSessionSummon(workspace, 's1')).toEqual(PACKAGE);
      await writeSessionSummon(workspace, 's1', PLUGIN);
      expect(await readSessionSummon(workspace, 's1')).toEqual(PLUGIN);
    });
  });

  it('显式不带落成 null，而不是删掉文档', async () => {
    await withHost({}, async (_host, workspace) => {
      await writeSessionSummon(workspace, 's1', PLUGIN);
      await writeSessionSummon(workspace, 's1', undefined);
      expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
      const raw = await workspace.process.docs.read(
        path.join(workspace.scope.paths.sessions, 's1', 'summon.json'),
      );
      expect(JSON.parse(raw ?? '{}')).toEqual({ summoned: null });
    });
  });

  it('两条会话各带各的，互不影响', async () => {
    await withHost({}, async (_host, workspace) => {
      await writeSessionSummon(workspace, 's1', PACKAGE);
      await writeSessionSummon(workspace, 's2', PLUGIN);
      expect(await readSessionSummon(workspace, 's1')).toEqual(PACKAGE);
      expect(await readSessionSummon(workspace, 's2')).toEqual(PLUGIN);
    });
  });

  it.each([
    [
      '旧形状 { kind, id }',
      'summon.json',
      JSON.stringify({ summoned: { kind: 'expert', id: 'x' } }),
    ],
    ['坏掉的文档', 'summon.json', '{ not json'],
    ['缺提供方', 'summon.json', JSON.stringify({ summoned: { id: 'x' } })],
    ['旧文件名里的旧格式', 'team.json', JSON.stringify({ team: 'x' })],
  ])('%s 一律按"不带"处理，不猜一个', async (_label, name, raw) => {
    await withHost({}, async (_host, workspace) => {
      await writeDoc(workspace, 's1', name, raw);
      expect(await readSessionSummon(workspace, 's1')).toBeUndefined();
    });
  });
});

/**
 * **声明只有一份，而且宿主这边一处转出都不留。**
 *
 * 这一节最早是变异检验补出来的：把本模块的再导出换成"照抄一份同形状的声明"，上面那
 * 十三条一条都不红——`SummonRef` 是类型（运行期被擦掉），`SUMMON_KINDS` 结构相等，
 * 两者都不构成任何一条既有断言的区分点。而调度任务的类型
 * 那条裁决要守的恰恰就是"同一个声明"。
 *
 * ## 中转站已经拆了，因此这三条守的不再是同一件事
 *
 * 宿主的会话文档模块从前把这三个名字原样转出，于是"闭集是不是 core 那个数组"用同一性
 * （`toBe`）钉得住。**再导出站正是副本最容易复发的地方**：一个转出站与一份照抄的声明
 * 在所有消费点看来完全同形，退化的那一刻没有任何编译错误。转出拆掉之后那条同一性断言
 * 无处可钉（本模块不再导出任何一个名字），换成下面这三条：
 *
 *  1. **整棵 `src/` 里没有第二份声明**——第四份副本落在同包别的文件里时，后果与中转站
 *     自己退化完全一样：「宿主认得动的 kind」与「界面召唤得动的 kind」成了两个答案。
 *  2. **凡是引这两个名字的，引的都是 `@topos/core/protocol`**——它顶掉了那条同一性断言。
 *     转出站一旦复活，它的消费点会引到那个站上，这一条当场点名。
 *  3. **这道闸真的扫到了文件**。第 1、2 两条都是"没有命中即绿"，`SRC_ROOT` 一旦漂掉
 *     （改目录布局、挪测试文件）它们双双恒绿，而恒绿的用例比没有用例更坏。
 *
 * 扫整棵树的形态本仓已有成熟样板（`topos-cli` 的 `test/package/layer-boundaries.test.ts`，
 * 以及那几份领域无关跳闸用例）。
 *
 * **判据要求名字后面直接跟着 `=` / `{` / `<` / `extends`**，也就是真的在**声明**它：
 * 光认 `type SummonRef` 会把 `import type { … }` 里的内联写法一并判成副本，于是这一条
 * 会在每个消费点身上恒红——那种用例只会被人删掉。反过来，漏掉 `extends` 的那一版
 * （本轮之前就是）让 `interface SummonRef extends Foo {` 这种副本整个走了过去。
 */
describe('召唤引用的声明只有一份', () => {
  it('整棵 src/ 里没有第二份 SummonRef / SummonShape 声明', async () => {
    expect(await srcFilesMatching(SUMMON_DECLARATION)).toEqual([]);
  });

  it('整棵 src/ 里引这两个名字都引协议层，没有第二个来源', async () => {
    expect(await summonImportSources()).toEqual(['@topos/core/protocol']);
  });

  it('这道闸真的扫到了 src/——扫空的那一版上面两条会双双恒绿', async () => {
    expect(await scannedSrcFiles()).toContain('session-summon.ts');
  });
});

/** 真正在声明这两个名字的那种写法；内联类型导入不算。 */
const SUMMON_DECLARATION = /\b(?:interface|type)\s+Summon(?:Ref|Shape)\b\s*(?:extends\b|[=<{])/;

/** 引这两个名字的那种写法，捕获它的来源。 */
const SUMMON_IMPORT =
  /import\s+(?:type\s+)?\{[^}]*\bSummon(?:Ref|Shape)\b[^}]*\}\s+from\s+'([^']+)'/g;

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');

async function typeScriptFilesUnder(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return typeScriptFilesUnder(full);
      }
      return /\.tsx?$/.test(entry.name) ? [full] : [];
    }),
  );
  return nested.flat();
}

async function scannedSrcFiles(): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  return files.map((one) => path.relative(SRC_ROOT, one));
}

/** 交回**文件名**而不是一个布尔：红的时候要一眼看得出第四份副本落在哪儿。 */
async function srcFilesMatching(pattern: RegExp): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  const hits = await Promise.all(
    files.map(async (file) =>
      pattern.test(await readFile(file, 'utf8')) ? [path.relative(SRC_ROOT, file)] : [],
    ),
  );
  return hits.flat();
}

/** 整棵 `src/` 里这两个名字的来源去重。**空表也是失败**：那说明一处都没扫到。 */
async function summonImportSources(): Promise<readonly string[]> {
  const files = await typeScriptFilesUnder(SRC_ROOT);
  const sources = await Promise.all(
    files.map(async (file) =>
      [...(await readFile(file, 'utf8')).matchAll(SUMMON_IMPORT)].map((one) => one[1] as string),
    ),
  );
  return [...new Set(sources.flat())].sort();
}
