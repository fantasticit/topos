/**
 * **工具失败的分类必须落进 `tool.result`，不能只留一句人话。**
 *
 * `isError` 只说得出"错了"，而下一步完全取决于错在哪一类：`launch-failed` 的分类是
 * `never-ran`——整轮必须终止，重试无意义；`command-failed` 则是命令真跑了并返回非零，
 * 模型该读着 stderr 继续干活。两者在日志里此前长得一模一样。
 *
 * 实测现场（`topos-observability` 的由来）：沙箱根不在盘上，子进程带着一个不存在的
 * cwd 起不来，Node 报 `spawn … ENOENT`，日志里躺着「进程未能启动：…」这句中文，
 * 而真正的分类 `launch-failed` 一个字都没有。改一次文案，所有归因当场失效。
 *
 * 因此这条用例**不造替身结果**：真的用 Node 的进程运行器、真的给一个不存在的工作区根，
 * 让 ENOENT 自己发生。判据落在**日志里那条 `tool.result` 的 `code`** 上。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { ConfinedArgv, SandboxSeam } from '@/exec/sandbox';
import { runAgentLoop } from '@/loop/run';
import { createNodeProcessRunner } from '@/node/process-runner';
import { createBashTool } from '@/tools/bash';
import type { Tool, ToolContext } from '@/tools/types';
import type { SessionEvent, ToolResultEvent } from '@/session/types';

import { makeLoopFixture, textStep, toolStep, userInput, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/**
 * 原样放行的沙箱接缝。**刻意不加任何前缀**：加一个不存在的包装程序，ENOENT 就成了
 * "包装器不在盘上"，而这条用例要的是"cwd 不在盘上"——那样它会因为错误的理由变绿。
 */
const passthrough: SandboxSeam = {
  confine(argv: readonly string[]): ConfinedArgv {
    return {
      argv: [...argv],
      backend: 'passthrough',
      denialSignatures: [],
      enforcement: 'full',
      runnerFailureRules: [],
    };
  },
};

function resultsOf(events: readonly SessionEvent[]): readonly ToolResultEvent[] {
  return events.filter((event): event is ToolResultEvent => event.type === 'tool.result');
}

/** 把工具上下文的工作区根换成一个**不存在**的目录，其余照旧。 */
function withMissingRoot(context: ToolContext, root: string): ToolContext {
  return { ...context, policy: { mode: 'workspace-write', workspaceRoot: root } };
}

describe('工具结果里的结构化错误码', () => {
  it('工具产生的媒体附件定位符完整写入会话事件', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'MediaProbe', input: {} }]),
      textStep('已收到'),
    ]);
    const locator = 'a'.repeat(64);
    const tool: Tool = {
      name: 'MediaProbe',
      description: '产生一份媒体结果',
      inputSchema: { type: 'object', properties: {} },
      execute: () =>
        Promise.resolve({
          ok: true,
          output: '图片已保存',
          attachments: [{ locator, mediaType: 'image/png', bytes: 3 }],
        }),
    };

    await runAgentLoop({
      runId: 'run-media-result',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('生成媒体'),
    });

    expect(resultsOf(await fixture.records())[0]?.attachments).toEqual([
      { locator, mediaType: 'image/png', bytes: 3 },
    ]);
  });

  it('沙箱根不在盘上：子进程起不来，日志里的分类是 launch-failed 而不只是一句人话', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'Bash', input: { command: 'echo ok' } }]),
    ]);
    const missing = path.join(fixture.workspaceRoot, '早就不在了');
    expect(fs.existsSync(missing)).toBe(false);

    const result = await runAgentLoop({
      runId: 'run-launch-failed',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [
        createBashTool({
          requiredEnforcement: 'full',
          runner: createNodeProcessRunner(),
          sandbox: passthrough,
        }),
      ],
      toolContext: withMissingRoot(fixture.toolContext, missing),
      events: fixture.sink,
      input: userInput('跑条命令'),
    });

    const results = resultsOf(await fixture.records());
    expect(results).toHaveLength(1);
    expect(results[0]?.isError).toBe(true);
    expect(results[0]?.code).toBe('launch-failed');
    // 它属于 `never-ran`，因此整轮必须就此终止——码与处置是同一件事的两面。
    expect(result.status).toBe('error');
  });

  it('成功的工具结果不写这个字段——缺席就是"没有分类"，不是某个默认值', async () => {
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'c1', name: 'SuccessProbe', input: {} }]),
      textStep('好了'),
    ]);
    const tool: Tool = {
      name: 'SuccessProbe',
      description: '返回一份成功结果',
      inputSchema: { type: 'object', properties: {} },
      execute: () => Promise.resolve({ ok: true, output: 'ok' }),
    };

    await runAgentLoop({
      runId: 'run-launch-ok',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      input: userInput('跑条命令'),
    });

    const results = resultsOf(await fixture.records());
    expect(results).toHaveLength(1);
    expect(results[0]?.isError).toBe(false);
    expect(results[0]).not.toHaveProperty('code');
  });
});
