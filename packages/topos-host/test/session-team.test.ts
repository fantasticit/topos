/**
 * **「这一段会话带着谁」是一个判别联合，不是一个团队名**（`topos-expert-market` D4，第 8 步）。
 *
 * 这个字段原来的类型是 `{ team: string | null }`——**里面没有第二种取值的位置**。
 * 召唤要落在同一个字段上（互斥是 D4 的裁决：团队装的是团章 + 黑板 + 编排权闸门，
 * 且团章写着「成员不许派子代理」，而被召唤的专家不是成员、倾向能派；共存的第一个
 * 问题就是「被召唤的专家算不算团队成员」，两条裁决直接对撞），于是它变成
 * `{ kind: 'expert' | 'team', id } | null`。
 *
 * 原来那三条性质一条都没变，每一条仍然对应一种"安静地带错人"的方式：
 *
 *  1. **没选过就跟环境变量**——不然升级之后所有既有部署的团队一起消失，且不报错。
 *  2. **显式选"不带"要压过环境变量**。两者落在同一个字段上，若"清空"被实现成
 *     "删掉记录"，下一次读又会退回环境变量——用户关掉的东西自己回来了。
 *  3. **两条会话各带各的**。
 *
 * 加的那一条是**落盘格式的向后兼容**：这个文件在用户盘上已经有了，旧格式读不回来
 * 的现象是「升级之后我选的团队没了」，而它同样不报错。
 */
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import type { WorkspaceContext } from '@topos/core';
import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { writeSessionAssetSelection } from '@topos/core';
import { hostAssetSelection } from '@/plugin-asset-selection.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-session-team-'));
  dirs.push(made);
  return made;
}

async function withHost(
  env: Record<string, string>,
  run: (host: ToposHost) => Promise<void>,
): Promise<void> {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home, env });
  try {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await host.createSession('s1', 'w1');
    await run(host);
  } finally {
    host.dispose();
  }
}

/** 直接往盘上写一份文档：**旧格式**要用这条路，`writeSessionAssetSelection` 已经不产出它了。 */
async function writeDoc(
  workspace: WorkspaceContext,
  sessionId: string,
  raw: string,
): Promise<void> {
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.sessions, sessionId, 'team.json'),
    raw,
  );
}

describe('会话级的「这一段带着谁」', () => {
  it('没选过时跟着 TOPOS_TEAM 走——既有部署升级之后团队不会凭空消失', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      expect(await hostAssetSelection(host, workspace, 's1')).toEqual({
        kind: 'team',
        id: 'research-brief',
        provider: '@topos/plugin-team',
      });
    });
  });

  it('环境变量也没有时就是不带任何人', async () => {
    await withHost({}, async (host) => {
      const workspace = await host.workspaceOf('w1');

      expect(await hostAssetSelection(host, workspace, 's1')).toBeUndefined();
    });
  });

  it('召唤一个专家之后读回来的是那个专家，而不是一个团队名', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeSessionAssetSelection(workspace, 's1', {
        kind: 'expert',
        id: 'ui-designer',
        provider: '@topos/plugin-subagent',
      });

      expect(await hostAssetSelection(host, workspace, 's1')).toEqual({
        kind: 'expert',
        id: 'ui-designer',
        provider: '@topos/plugin-subagent',
      });
    });
  });

  /**
   * **互斥不是一条规则，是这个字段只有一个位置。**
   *
   * 写在这里是因为它是 D4 那条裁决的落点：选一个自动清另一个，界面上那枚芯片
   * 因此只可能有一枚。用两个字段实现的话，「同时带着团队和专家」是一个表达得出来
   * 的状态，而那时「被召唤的专家算不算团队成员」没人答得出。
   */
  it('选专家自动清团队，反过来也一样——这个字段只装得下一个', async () => {
    await withHost({}, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeSessionAssetSelection(workspace, 's1', {
        kind: 'team',
        id: 'review',
        provider: '@topos/plugin-team',
      });
      await writeSessionAssetSelection(workspace, 's1', {
        kind: 'expert',
        id: 'ui-designer',
        provider: '@topos/plugin-subagent',
      });
      const afterExpert = await hostAssetSelection(host, workspace, 's1');
      await writeSessionAssetSelection(workspace, 's1', {
        kind: 'team',
        id: 'review',
        provider: '@topos/plugin-team',
      });
      const afterTeam = await hostAssetSelection(host, workspace, 's1');

      expect([afterExpert, afterTeam]).toEqual([
        { kind: 'expert', id: 'ui-designer', provider: '@topos/plugin-subagent' },
        { kind: 'team', id: 'review', provider: '@topos/plugin-team' },
      ]);
    });
  });

  it('显式选"不带"压过环境变量，而不是退回它', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeSessionAssetSelection(workspace, 's1', undefined);

      // 「没选过」与「选了不带」必须是两种状态：合成一种的话，用户关掉的团队会自己回来。
      expect(await hostAssetSelection(host, workspace, 's1')).toBeUndefined();
    });
  });

  it('两条会话各带各的，互不影响', async () => {
    await withHost({}, async (host) => {
      await host.createSession('s2', 'w1');
      const workspace = await host.workspaceOf('w1');

      await writeSessionAssetSelection(workspace, 's1', {
        kind: 'team',
        id: 'bug-hunt',
        provider: '@topos/plugin-team',
      });

      expect([
        await hostAssetSelection(host, workspace, 's1'),
        await hostAssetSelection(host, workspace, 's2'),
      ]).toEqual([{ kind: 'team', id: 'bug-hunt', provider: '@topos/plugin-team' }, undefined]);
    });
  });

  /**
   * **旧格式读得回来**：`{ team: "x" }` 是这个文件在用户盘上已经有的形状。
   *
   * 读不回来的现象是「升级之后我选的团队没了」，而它退回环境变量或退回"不带"
   * 都不报错——这正是本仓反复吃亏的那一类静默。
   */
  it('旧格式 { team: "x" } 读回来是一个团队，不是"没选过"', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeDoc(workspace, 's1', '{\n  "team": "bug-hunt"\n}\n');

      expect(await hostAssetSelection(host, workspace, 's1')).toEqual({
        kind: 'team',
        id: 'bug-hunt',
        provider: '@topos/plugin-team',
      });
    });
  });

  it('旧格式 { team: null } 仍然是"显式不带"，不退回环境变量', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeDoc(workspace, 's1', '{\n  "team": null\n}\n');

      expect(await hostAssetSelection(host, workspace, 's1')).toBeUndefined();
    });
  });

  /**
   * 坏掉的文档按**显式的"不带"**处理，不退回环境变量：退回会让一次文件损坏静默
   * 恢复成一个用户没选过的团队（而团队定义的是编排权）；抛错会让这条会话再也打不开。
   */
  it('文档坏了按"不带"处理，不静默恢复成环境变量里那个团队', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeDoc(workspace, 's1', '{ 这不是 json');

      await expect(hostAssetSelection(host, workspace, 's1')).rejects.toMatchObject({
        code: 'INVALID_ASSET_SELECTION',
      });
    });
  });

  /**
   * **认不得的 kind 不许猜**。猜成 `team` 的话，一份从将来某个版本回滚下来的文档
   * 会让用户带上一个他从没选过的团队，而那件事不报错。
   */
  it('kind 认不得时按"不带"处理，不猜一个', async () => {
    await withHost({}, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeDoc(workspace, 's1', '{"summoned":{"kind":"workflow","id":"x"}}');

      await expect(hostAssetSelection(host, workspace, 's1')).rejects.toMatchObject({
        code: 'ASSET_PROVIDER_MISSING',
      });
    });
  });
});

/**
 * **声明只有一份，而且宿主这边一处转出都不留。**
 *
 * 这一节最早是变异检验补出来的：把本模块的再导出换成"照抄一份同形状的声明"，上面那
 * 十三条一条都不红——`SummonRef` 是类型（运行期被擦掉），`SUMMON_KINDS` 结构相等，
 * 两者都不构成任何一条既有断言的区分点。而 `@topos/plugin-automation` 的 `types.ts`
 * 那条裁决要守的恰恰就是"同一个声明"。
 *
 * ## 中转站已经拆了，因此这三条守的不再是同一件事
 *
 * `session-team.ts` 从前把这三个名字原样转出，于是"闭集是不是 core 那个数组"用同一性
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
  it('整棵 src/ 里没有第二份 SummonRef / SummonKind 声明', async () => {
    expect(await srcFilesMatching(SUMMON_DECLARATION)).toEqual([]);
  });

  it('整棵 src/ 里引这两个名字都引协议层，没有第二个来源', async () => {
    expect(await summonImportSources()).toEqual(['@topos/core/protocol']);
  });

  it('这道闸真的扫到了 src/——扫空的那一版上面两条会双双恒绿', async () => {
    expect(await scannedSrcFiles()).toContain('plugin-asset-selection.ts');
  });
});

/** 真正在声明这两个名字的那种写法；内联类型导入不算。 */
const SUMMON_DECLARATION = /\b(?:interface|type)\s+Summon(?:Ref|Kind)\b\s*(?:extends\b|[=<{])/;

/** 引这两个名字的那种写法，捕获它的来源。 */
const SUMMON_IMPORT =
  /import\s+(?:type\s+)?\{[^}]*\bSummon(?:Ref|Kind)\b[^}]*\}\s+from\s+'([^']+)'/g;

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
