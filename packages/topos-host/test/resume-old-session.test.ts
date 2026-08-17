/**
 * **在一个历史会话里接着说下一句。**
 *
 * 会话表是纯内存的，sidecar 一重启就空了；而 `listSessions` 会把盘上留下的会话也
 * 列出来（`restored`），`replayHistory` 还会把它的历史投影回界面。于是用户看到的是：
 * 会话在列表里、点进去有内容、**发一句就报「会话 X 不存在」**。
 *
 * 这是一处不对称——读那一路认盘上的会话，写那一路只认内存里的。用户没有任何办法
 * 从界面上看出这个区别，他只知道"刷新之后这个对话就废了"。
 *
 * 修的方向是让写那一路也认：盘上有日志就把它接回内存表，而不是报错。
 * **不是**去掉列表里的历史会话——那会让"重启后看得见昨天的对话"这件事一起没掉。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-resume-'));
  dirs.push(made);
  return made;
}

/** 造一个"上一次进程留下的"会话：盘上有日志，内存里没有。 */
async function plantHistory(home: string, sessionId: string): Promise<void> {
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w1', 'w1');
    const workspace = await host.workspaceOf('w1');
    await openSessionLog({ store: workspace.events, sessionId }).append([
      { type: 'session.started', sessionId },
      { type: 'user.message', text: '昨天说的那件事' },
    ] as never);
  } finally {
    host.dispose();
  }
}

/** 不联网的端点：说一句就收工，并把收到的请求留下来。 */
function recordingTransport(): { id: string; requests: unknown[]; stream: unknown } {
  const requests: unknown[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: unknown): AsyncIterable<never> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' } as never;
      yield { type: 'text_delta', text: '好' } as never;
      yield { type: 'stop', reason: 'end_turn' } as never;
      yield {
        type: 'usage',
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
      } as never;
    },
  };
}

/** 等这一轮真的收场——`submit` 只负责派活。 */
function settledOf(host: ToposHost, sessionId: string): Promise<void> {
  let started = false;
  return new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      const status = envelope as { type?: string; sessionId?: string; phase?: string };
      if (status.type !== 'status' || status.sessionId !== sessionId) {
        return;
      }
      if (status.phase === 'running') {
        started = true;
      } else if (status.phase === 'idle' && started) {
        stop();
        resolve();
      }
    });
  });
}

describe('sidecar 重启之后', () => {
  it('历史会话仍然列得出来——这一条已经成立，作为对照', async () => {
    const home = await tempHome();
    await plantHistory(home, 'old');
    const host = new ToposHost({ home, homedir: home, env: {} });
    try {
      host.selectWorkspace('w1');

      const listed = await host.listSessions('w1');

      expect(listed.map((one) => one.sessionId)).toContain('old');
    } finally {
      host.dispose();
    }
  });

  it('**在它里面接着说下一句**——看得见却发不出去，那个对话就废了', async () => {
    const home = await tempHome();
    await plantHistory(home, 'old');
    const transport = recordingTransport();
    const host = new ToposHost({ home, homedir: home, env: {}, transport: transport as never });
    try {
      host.selectWorkspace('w1');
      await host.upsertModel(
        { id: 'p1', displayName: 'x', baseUrl: 'http://127.0.0.1:9', model: 'm', fillUsage: [] },
        'sk',
      );
      await host.selectModel('p1');

      const settled = settledOf(host, 'old');
      await host.submit('old', '接着说', 'workspace-write');
      await settled;

      /*
       * 判据不是"没抛错"，是**模型真的看见了这一轮**，而且**带着之前那句**——
       * 接着聊的实质就是这个。只断言不抛的话，一个把历史丢光、当成新会话开跑的
       * 实现照样能过。
       */
      const sent = JSON.stringify(transport.requests[0] ?? {});
      expect(sent).toContain('接着说');
      expect(sent).toContain('昨天说的那件事');
    } finally {
      host.dispose();
    }
  });

  it('盘上也没有的会话仍然报错——那是真的不存在，不能凭空造一个', async () => {
    const home = await tempHome();
    await plantHistory(home, 'old');
    const host = new ToposHost({
      home,
      homedir: home,
      env: {},
      transport: recordingTransport() as never,
    });
    try {
      host.selectWorkspace('w1');
      /*
       * **模型要先配上**，否则 `requireModel` 抢先抛"没有可用的当前模型档案"，
       * 这条用例根本走不到会话那一步——它此前正是靠这个无关错误在过。
       */
      await host.upsertModel(
        { id: 'p1', displayName: 'x', baseUrl: 'http://127.0.0.1:9', model: 'm', fillUsage: [] },
        'sk',
      );
      await host.selectModel('p1');

      /*
       * 判据不是"抛了点什么"——去掉存在性检查之后，抛出的会变成 driver 里的另一种
       * 失败，那条断言照样绿（实测过）。要断的是**这个标识没被凭空变成一个会话**：
       * 拼错一个 id 就悄悄开出一个新对话，比报错糟得多。
       */
      await expect(host.submit('从来没有过', '喂', 'workspace-write')).rejects.toThrow(/不存在/);
      const listed = await host.listSessions('w1');
      expect(listed.map((one) => one.sessionId)).not.toContain('从来没有过');
    } finally {
      host.dispose();
    }
  });
});
