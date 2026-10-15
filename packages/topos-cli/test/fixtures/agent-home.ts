/**
 * 命令面测试的共用夹具：**一个真的 `AGENT_HOME`，外加一个不联网的模型端点**。
 *
 * 替身只有一处——模型传输层。工作区、清单、会话日志、提示词装配、沙箱接缝
 * 一律用真的：命令面的价值恰恰在于"这些东西真的被接上了"，而接线错误
 * 只有在真目录上才会显形。这与 `run.test.ts` 是同一条纪律，区别只是
 * 那边连的是脚本化运行体，这边连的是真运行时。
 */
import fs from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { ModelStreamChunk, ModelTransport, ModelUsage, TransportRequest } from '@topos/core';

import { ENV_KEYS } from '@cli/commands/config.js';

/** 四项俱全的用量。缺一项 `@topos/core` 会当场拒绝，那是它的契约不是我们的。 */
export const FAKE_USAGE: ModelUsage = {
  inputTokens: 11,
  outputTokens: 7,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};

export interface TempHome {
  readonly home: string;
  /** 配好端点的环境表。测试直接把它交给 `runCli`。 */
  env(extra?: Readonly<Record<string, string>>): Readonly<Record<string, string>>;
  cleanup(): Promise<void>;
}

/**
 * 造一个临时 `AGENT_HOME`。
 *
 * `realpathSync` 不能省：macOS 的 `tmpdir()` 本身是软链，不解析的话工作区根
 * 与解析出来的路径差一个前缀，边界相关的断言测的就不是边界了。
 */
export function makeHome(): TempHome {
  const home = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'topos-cli-')));
  return {
    home,
    env: (extra = {}) => ({
      [ENV_KEYS.home]: home,
      /*
       * **用户名必须显式给**，不能靠缺省。
       *
       * 不给的话，解析会一路落到引导文件——而那是开发者本机真实的
       * `~/.topos/home.json`。它里面的 `user` 一旦不是 `local`，这批用例就会去另一个
       * 用户目录下找工作区，然后以一种和产品缺陷一模一样的方式失败（"工作区 default
       * （用户 xxx）不存在"）。在干净机器上它们照样绿，于是这个坑只在某些人的机器上显形。
       */
      [ENV_KEYS.user]: 'local',
      /*
       * **主目录也指到临时目录。**
       *
       * 新建工作空间的缺省落点是 `~/topos/<id>`；不指的话用例会真的在开发者的
       * `~` 下建出目录。与上面那条 `TOPOS_USER` 同一个道理：用例该自带一个完整
       * 的世界，而不是碰运气用机器上碰巧有的那个。
       */
      HOME: home,
      [ENV_KEYS.baseUrl]: 'http://127.0.0.1:11434/v1',
      [ENV_KEYS.apiKey]: 'test-key',
      [ENV_KEYS.model]: 'test-model',
      TOPOS_ASCII: '1',
      ...extra,
    }),
    cleanup: async () => {
      await rm(home, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    },
  };
}

/** 一次模型调用要吐的东西。按序消费，用尽后重复最后一轮。 */
export type ModelTurn = readonly ModelStreamChunk[];

export interface FakeModel extends ModelTransport {
  /** 收到的每一次请求，按序。断言"重放没发起模型调用"用它。 */
  readonly requests: readonly TransportRequest[];
}

/** 说一句话就收工的一轮。 */
export function saysTurn(text: string): ModelTurn {
  return [
    { type: 'message_start', messageId: 'm1' },
    { type: 'text_delta', text },
    { type: 'stop', reason: 'end_turn' },
    { type: 'usage', usage: FAKE_USAGE },
  ];
}

/** 调一次工具的一轮。输入按 JSON 分片下发，与真端点的形状一致。 */
export function callsToolTurn(callId: string, name: string, input: unknown): ModelTurn {
  return [
    { type: 'message_start', messageId: `m-${callId}` },
    { type: 'tool_call_start', callId, name },
    { type: 'tool_call_input_delta', callId, partialJson: JSON.stringify(input) },
    { type: 'tool_call_end', callId },
    { type: 'stop', reason: 'tool_use' },
    { type: 'usage', usage: FAKE_USAGE },
  ];
}

/** 一个按脚本吐分块的端点。**它不联网**，其余一概是真的。 */
export function fakeModel(turns: readonly ModelTurn[]): FakeModel {
  const requests: TransportRequest[] = [];
  let cursor = 0;
  return {
    id: 'fake-endpoint',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      const turn = turns[Math.min(cursor, turns.length - 1)] ?? [];
      cursor += 1;
      for (const chunk of turn) {
        yield chunk;
      }
    },
  };
}
