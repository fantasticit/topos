/**
 * 端到端：**一次运行产出多个产物 → 列表 → 详情 → 取回 → 下次会话检索并复用**
 * （`topos-artifacts` tasks 10.3）。
 *
 * 与 `artifact-wire.test.ts` 的分工：那一份钉的是"每一处接线接对了没有"，
 * 一处一条；这一份钉的是**整条链走得通**。两者都要有——只有前者，链条中间断了
 * 没人知道（每一段自己都是绿的）；只有后者，断在哪一段查不出来。
 *
 * 全程走真装配：真目录、真索引、真内容寻址存储、真边界解析。替身只有传输层
 * （不联网）、沙箱与子进程运行器（要起进程且各平台行为不同）。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DEFAULT_OUTPUT_DIRNAME, artifactPublishedEvent, exportArtifact } from '@/artifact';
import { beginRun, createAgent, openSessionContext } from '@/composition/index';
import { createNodePathResolver } from '@/node/path-resolver';
import type { PermissionReply } from '@/protocol';

import { textStep, toolStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const write = (callId: string, relative: string, contents: string) =>
  toolStep([{ callId, name: 'Write', input: { path: relative, contents } }]);

/**
 * 第一次会话：往约定输出目录写两份交付物，再显式发布第三份。
 *
 * 刻意混用两种声明方式——它们是**仅有的**两条产物来路，端到端必须同时走通。
 */
const firstSession = [
  write('c1', `${DEFAULT_OUTPUT_DIRNAME}/report.md`, '# 结论\n三条。'),
  write('c2', `${DEFAULT_OUTPUT_DIRNAME}/data.csv`, 'a,b\n1,2\n'),
  write('c3', 'draft.txt', '草稿正文'),
  toolStep([
    {
      callId: 'c4',
      name: 'artifact_publish',
      input: { path: 'draft.txt', description: '定稿', labels: ['季度'] },
    },
  ]),
  textStep('三份都产出了。'),
];

/** 第二次会话：先检索，再把上次那份取回来接着用。 */
const secondSession = [
  toolStep([{ callId: 'd1', name: 'artifact_search', input: { query: 'report' } }]),
  textStep('找到了，先看看再说。'),
];

describe('产物端到端', () => {
  it('一次运行产出多个产物 → 列表 → 详情 → 取回 → 下次会话检索并复用', async () => {
    fixture = await makeAgentFixture({
      attempts: [...firstSession, ...secondSession],
      sessionId: 's1',
      runId: 'r1',
    });
    const library = fixture.workspace.artifacts;

    // ── 产出：一次运行，三份产物，两种来路 ────────────────────────────────
    await fixture.agent().start({ input: userInput('干活并交付') });

    // ── 列表：只回元数据，且按名字都在 ────────────────────────────────────
    const listed = await library.search();
    expect(listed.map((entry) => entry.artifact.name).sort()).toEqual([
      'data.csv',
      'draft.txt',
      'report.md',
    ]);
    expect(listed.map((entry) => entry.artifact.origin.via).sort()).toEqual([
      'output-dir',
      'output-dir',
      'publish',
    ]);
    // 元数据里没有内容字段——列表是元数据面，内容要另外取。
    expect(listed.every((entry) => !Object.hasOwn(entry.artifact, 'content'))).toBe(true);

    // ── 详情：按标识拿到完整元数据，且能区分「可用」与别的结局 ────────────
    const target = listed.find((entry) => entry.artifact.name === 'report.md');
    const detail = await library.get(target?.artifact.id ?? '');
    expect(detail.kind).toBe('available');
    expect(detail.kind === 'available' && detail.entry.artifact.mediaType).toBe('text/markdown');
    expect(detail.kind === 'available' && detail.entry.artifact.origin.runId).toBe('r1');

    // ── 取回：内容与产出时一致，且此后改工作区里的原文件不影响快照 ────────
    const content = await library.fetch(target?.artifact.id ?? '');
    expect(new TextDecoder().decode(content)).toBe('# 结论\n三条。');
    const published = listed.find((entry) => entry.artifact.name === 'draft.txt');
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'draft.txt'), '被改掉了');
    expect(new TextDecoder().decode(await library.fetch(published?.artifact.id ?? ''))).toBe(
      '草稿正文',
    );

    // ── 下次会话：换一个会话，检索得到，取回后按普通文件继续用 ────────────
    const next = openSessionContext(fixture.workspace, { sessionId: 's2' });
    const nextRun = beginRun(next, { runId: 'r2' });
    try {
      const agent = createAgent(nextRun, {
        modelName: 'topos-test-model',
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        retry: { baseDelayMs: 0, sleep: async () => {} },
      });
      const result = await agent.start({ input: userInput('把上次的结论找出来') });
      expect(result.status).toBe('ok');

      // 上次会话的产出在这次会话里检索得到——资料库挂在工作区上，不随会话消失。
      // 本次会话在轮次末又扫了一遍约定输出目录，于是同名的那份被**并列**收录：
      // 跨会话不自动串链（宁可多列，不可错并），因此 s1 那一件原样还在。
      const acrossSessions = await fixture.workspace.artifacts.search({ text: 'report' });
      expect(
        acrossSessions.find((entry) => entry.artifact.id === target?.artifact.id)?.artifact.origin
          .sessionId,
      ).toBe('s1');
      expect(new Set(acrossSessions.map((entry) => entry.artifact.origin.sessionId))).toEqual(
        new Set(['s1', 's2']),
      );

      const readTool = agent.tools.find((tool) => tool.name === 'artifact_read');
      const fetched = await readTool?.execute(
        { id: target?.artifact.id, path: 'reused/report.md' },
        agent.toolContext,
      );
      expect(fetched?.ok).toBe(true);
      // 取回之后它就是一个普通文件：真的躺在工作区里，内容就是那份快照。
      expect(fs.readFileSync(path.join(fixture.workspaceRoot, 'reused', 'report.md'), 'utf8')).toBe(
        '# 结论\n三条。',
      );
    } finally {
      nextRun.dispose();
    }
  });

  it('产出的每一件都能投影成线上视图，且视图里一个下载地址都没有', async () => {
    fixture = await makeAgentFixture({ attempts: firstSession, sessionId: 's1', runId: 'r1' });

    await fixture.agent().start({ input: userInput('干活并交付') });

    const events = (await fixture.workspace.artifacts.search()).map((entry) =>
      artifactPublishedEvent(entry.artifact),
    );

    expect(events).toHaveLength(3);
    const wire = JSON.stringify(events);
    expect(/[a-z][a-z0-9+.-]*:\/\//i.test(wire)).toBe(false);
    // 定位符在，且每一个都是不透明的定长十六进制串。
    expect(events.every((event) => /^[0-9a-f]{64}$/.test(event.artifact.locator))).toBe(true);
  });

  it('把产出的东西导出到工作区之外要审批，拒绝则工作区外一个文件都不多', async () => {
    fixture = await makeAgentFixture({ attempts: firstSession, sessionId: 's1', runId: 'r1' });
    await fixture.agent().start({ input: userInput('干活并交付') });
    const [entry] = await fixture.workspace.artifacts.search({ text: 'report' });
    const destination = path.join(fixture.home, 'leaked.md');

    const denied = await exportArtifact(
      {
        library: fixture.workspace.artifacts,
        fs: fixture.runtime.workspaceFs,
        resolver: createNodePathResolver(),
        workspaceRoot: fixture.workspaceRoot,
        permission: async (): Promise<PermissionReply> => ({
          type: 'permission',
          decision: 'rejected',
        }),
      },
      { id: entry?.artifact.id ?? '', destination },
    );

    expect(denied.kind).toBe('denied');
    expect(fs.existsSync(destination)).toBe(false);

    const allowed = await exportArtifact(
      {
        library: fixture.workspace.artifacts,
        fs: fixture.runtime.workspaceFs,
        resolver: createNodePathResolver(),
        workspaceRoot: fixture.workspaceRoot,
        permission: async (): Promise<PermissionReply> => ({
          type: 'permission',
          decision: 'allowed-once',
        }),
      },
      { id: entry?.artifact.id ?? '', destination },
    );

    expect(allowed.kind).toBe('exported');
    expect(fs.readFileSync(destination, 'utf8')).toBe('# 结论\n三条。');
  });
});
