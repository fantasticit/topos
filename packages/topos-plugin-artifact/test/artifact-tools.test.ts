import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME, type ArtifactRecord } from '@/artifact';
import { createArtifactLibrary, type ArtifactLibrary } from '@/library';
import { createLocalEventStore } from '@topos/core/testing';
import {
  createArtifactDraftTool,
  createArtifactPublishTool,
  createArtifactReadTool,
  createArtifactSearchTool,
} from '@/tools';
import type { Tool, ToolContext } from '@topos/core';

import { makeFixture, type Fixture } from './support/tools';

/**
 * design D6「资料库对模型可读」。
 *
 * 只做陈列的资料库价值有限——用户的真实需求包含「用上次那份东西继续」。
 * 因此模型要能检索它、取回它。两条界线在本文件里被反复钉：
 *  - **检索只返回元数据**：把命中的内容一并回给模型，一次检索就能把上下文灌爆；
 *  - **取回落进工作区**：此后它就是一个普通文件，改它不影响原产物（快照不可变）。
 */
interface ToolFixture {
  readonly base: Fixture;
  readonly library: ArtifactLibrary;
  readonly ctx: ToolContext;
  clock: number;
  tools(origin: { sessionId: string; runId: string }): {
    publish: Tool;
    search: Tool;
    read: Tool;
  };
}

let fixture: ToolFixture | undefined;

afterEach(() => {
  fixture?.base.cleanup();
  fixture = undefined;
});

function makeToolFixture(name: string): ToolFixture {
  const base = makeFixture(name);
  const state = { clock: 1_700_000_000_000, seq: 0 };
  const library = createArtifactLibrary({
    workspaceId: 'ws-1',
    index: createLocalEventStore<ArtifactRecord>({ root: path.join(base.base, 'library') }),
    blobs: base.ctx.blobs,
    now: () => state.clock,
    newId: () => {
      state.seq += 1;
      return `art-${String(state.seq).padStart(3, '0')}`;
    },
  });
  return {
    base,
    library,
    ctx: base.ctx,
    get clock(): number {
      return state.clock;
    },
    set clock(value: number) {
      state.clock = value;
    },
    tools: (origin) => ({
      publish: createArtifactPublishTool({ library, origin, dir: DEFAULT_OUTPUT_DIRNAME }),
      search: createArtifactSearchTool({ library }),
      read: createArtifactReadTool({ library }),
    }),
  };
}

const ORIGIN = { sessionId: 'sess-1', runId: 'run-1' };

describe('产物工具类别', () => {
  it('由插件工具自己按实际效果声明', () => {
    fixture = makeToolFixture('tool-kinds');
    const { publish, search, read } = fixture.tools(ORIGIN);
    const draft = createArtifactDraftTool({ dir: 'drafts' });

    expect([draft.kind, publish.kind, search.kind, read.kind]).toEqual([
      'write',
      'write',
      'search',
      'write',
    ]);
  });
});

describe('artifact_publish', () => {
  it('把一份内容交付出去，并记下是哪个工具、哪次运行产出的', async () => {
    fixture = makeToolFixture('publish');
    const { publish } = fixture.tools(ORIGIN);

    const result = await publish.execute(
      { name: 'report.md', contents: '# 结论', description: '最终结论', labels: ['对外'] },
      fixture.ctx,
    );

    expect(result.ok).toBe(true);
    const [entry] = await fixture.library.search();
    expect(entry?.artifact.name).toBe('report.md');
    expect(entry?.artifact.description).toBe('最终结论');
    expect(entry?.artifact.labels).toEqual(['对外']);
    expect(entry?.artifact.origin).toEqual({
      sessionId: 'sess-1',
      runId: 'run-1',
      tool: 'artifact_publish',
      via: 'publish',
    });
  });

  it('名字逃出工作区根被拒绝，且拒绝理由里不带解析后的真实路径', async () => {
    fixture = makeToolFixture('publish-escape');
    const outside = path.join(fixture.base.base, 'outside.txt');
    const { publish } = fixture.tools(ORIGIN);

    const result = await publish.execute(
      { name: '../../outside.txt', contents: '不该写出去的东西' },
      fixture.ctx,
    );

    expect(result.ok).toBe(false);
    expect(result.output).not.toContain(outside);
    expect(fs.existsSync(outside)).toBe(false);
    expect(await fixture.library.search()).toEqual([]);
  });

  it('可以显式声明取代关系；取代一个不存在的产物是一次可读的失败', async () => {
    fixture = makeToolFixture('publish-supersedes');
    const { publish } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.txt', contents: '第一版' }, fixture.ctx);

    const ok = await publish.execute(
      { name: 'a.txt', contents: '第二版', supersedes: 'art-001' },
      fixture.ctx,
    );
    const bad = await publish.execute(
      { name: 'a.txt', contents: '第三版', supersedes: 'art-nope' },
      fixture.ctx,
    );

    expect(ok.ok).toBe(true);
    expect(bad.ok).toBe(false);
    expect(bad.output).toContain('art-nope');
    expect(await fixture.library.search()).toHaveLength(1);
  });
});

describe('artifact_search 只返回元数据', () => {
  it('产物有 4 MiB，检索结果里没有它的内容，长度也远小于它', async () => {
    fixture = makeToolFixture('search-metadata');
    const huge = 'A'.repeat(4 * 1024 * 1024);
    const { publish, search } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'huge.bin', contents: huge }, fixture.ctx);

    const result = await search.execute({}, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('huge.bin');
    expect(result.output).not.toContain('AAAAAAAAAAAA');
    expect(result.output.length).toBeLessThan(1000);
  });

  it('结果里带得出标识与大小，模型据此决定要取回哪一个', async () => {
    fixture = makeToolFixture('search-fields');
    const { publish, search } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.csv', contents: 'a,b\n', labels: ['数据'] }, fixture.ctx);

    const result = await search.execute({ query: 'a.csv' }, fixture.ctx);

    expect(result.output).toContain('art-001');
    expect(result.output).toContain('a.csv');
    expect(result.output).toContain('数据');
  });

  it('按类型与标签筛选，条件叠加是收窄', async () => {
    fixture = makeToolFixture('search-filter');
    const { publish, search } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.csv', contents: 'x', labels: ['甲'] }, fixture.ctx);
    await publish.execute({ name: 'b.py', contents: 'y', labels: ['乙'] }, fixture.ctx);

    const byKind = await search.execute({ kind: 'code' }, fixture.ctx);
    const byLabel = await search.execute({ labels: ['甲'] }, fixture.ctx);
    const both = await search.execute({ kind: 'code', labels: ['甲'] }, fixture.ctx);

    expect(byKind.output).toContain('b.py');
    expect(byKind.output).not.toContain('a.csv');
    expect(byLabel.output).toContain('a.csv');
    expect(both.output).toContain('没有匹配');
  });

  it('资料库为空时明说没有，而不是回一段空白让模型去猜', async () => {
    fixture = makeToolFixture('search-empty');
    const { search } = fixture.tools(ORIGIN);

    const result = await search.execute({}, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('没有匹配');
  });

  it('已清理的产物照样列出来，并标着「已清理」——空白解释不了任何事', async () => {
    fixture = makeToolFixture('search-cleaned');
    const { publish, search } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.txt', contents: 'x' }, fixture.ctx);
    fixture.clock += 400 * 24 * 60 * 60 * 1000;
    await fixture.library.sweep();

    const result = await search.execute({}, fixture.ctx);

    expect(result.output).toContain('a.txt');
    expect(result.output).toContain('已清理');
  });
});

describe('artifact_read 取回到工作区', () => {
  it('内容落进工作区，此后就是一个普通文件', async () => {
    fixture = makeToolFixture('read-back');
    const { publish, read } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.txt', contents: '交付内容' }, fixture.ctx);

    const result = await read.execute({ id: 'art-001', path: 'restored/a.txt' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(fixture.base.disk('restored/a.txt')).toBe('交付内容');
  });

  it('取回后改它不影响原产物——快照是不可变的', async () => {
    fixture = makeToolFixture('read-mutate');
    const { publish, read } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.txt', contents: '原始内容' }, fixture.ctx);
    await read.execute({ id: 'art-001', path: 'copy.txt' }, fixture.ctx);

    fixture.base.file('copy.txt', '被改过的内容');

    expect(new TextDecoder().decode(await fixture.library.fetch('art-001'))).toBe('原始内容');
  });

  it('缺省落在工作区根下的产物名处，不必让模型先想一个路径', async () => {
    fixture = makeToolFixture('read-default-path');
    const { publish, read } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'report/q1.csv', contents: 'x' }, fixture.ctx);

    await read.execute({ id: 'art-001' }, fixture.ctx);

    expect(fixture.base.disk('report/q1.csv')).toBe('x');
  });

  it('目标路径越出工作区被拒绝，内容一个字节都不写出去', async () => {
    fixture = makeToolFixture('read-escape');
    const { publish, read } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.txt', contents: '机密' }, fixture.ctx);

    const result = await read.execute({ id: 'art-001', path: '../leaked.txt' }, fixture.ctx);

    expect(result.code).toBe('path-outside-workspace');
    expect(fs.existsSync(path.join(fixture.base.base, 'leaked.txt'))).toBe(false);
  });

  it('已清理与不存在给出不同的说法，模型据此知道该换一个还是别再试', async () => {
    fixture = makeToolFixture('read-cleaned');
    const { publish, read } = fixture.tools(ORIGIN);
    await publish.execute({ name: 'a.txt', contents: 'x' }, fixture.ctx);
    fixture.clock += 400 * 24 * 60 * 60 * 1000;
    await fixture.library.sweep();

    const cleaned = await read.execute({ id: 'art-001' }, fixture.ctx);
    const missing = await read.execute({ id: 'art-nope' }, fixture.ctx);

    expect(cleaned.code).toBe('resource-removed');
    expect(cleaned.output).toContain('已过期清理');
    expect(missing.code).toBe('resource-not-found');
    expect(missing.output).toContain('不存在');
  });
});

describe('跨会话引用既有产物继续工作', () => {
  it('上一次会话产出的东西，下一次会话检索得到、取得回、改得动', async () => {
    fixture = makeToolFixture('cross-session');
    // 第一次会话：产出一份交付物。
    const first = fixture.tools({ sessionId: 'sess-1', runId: 'run-1' });
    await first.publish.execute(
      { name: 'plan.md', contents: '第一次会话的成果', labels: ['计划'] },
      fixture.ctx,
    );
    // 工作区被清空——下一次会话不该依赖工作区里还留着什么。
    fs.rmSync(path.join(fixture.base.root, DEFAULT_OUTPUT_DIRNAME), {
      recursive: true,
      force: true,
    });

    // 第二次会话：只凭资料库找回它。
    const second = fixture.tools({ sessionId: 'sess-2', runId: 'run-2' });
    const found = await second.search.execute({ query: 'plan' }, fixture.ctx);
    const restored = await second.read.execute({ id: 'art-001', path: 'plan.md' }, fixture.ctx);
    const republished = await second.publish.execute(
      {
        name: 'plan.md',
        contents: '第一次会话的成果\n第二次会话的续写',
        supersedes: 'art-001',
      },
      fixture.ctx,
    );

    expect(found.output).toContain('plan.md');
    expect(restored.ok).toBe(true);
    expect(republished.ok).toBe(true);
    const heads = await fixture.library.search();
    expect(heads).toHaveLength(1);
    expect(heads[0]?.artifact.origin.sessionId).toBe('sess-2');
    expect(new TextDecoder().decode(await fixture.library.fetch(heads[0]?.artifact.id ?? ''))).toBe(
      '第一次会话的成果\n第二次会话的续写',
    );
    // 跨会话必须显式声明才成链——这一条正是上面那个 supersedes 参数在守的。
    expect(await fixture.library.history(heads[0]?.artifact.id ?? '')).toHaveLength(2);
  });
});
