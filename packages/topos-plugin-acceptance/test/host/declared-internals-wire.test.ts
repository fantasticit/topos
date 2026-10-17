/**
 * **停用一个插件，它声明过的词与用途不再出现在模型面前。**
 *
 * 汇总函数、变量展开各自的单测证明不了这条：只有从真实 Host 起两轮运行，才看得出
 * `run-wiring.ts` 用的是同一份启用集合。判据落在会话日志上——`system.prompt` 事件是模型所见
 * 全文的唯一记录，`tool.result` 是拒绝回执的唯一记录；两处都不看措辞，只看「声明过的词在不在」。
 */
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  openSessionLog,
  promptHashOf,
  type ModelStreamChunk,
  type ModelTransport,
  type SessionEvent,
  type SystemPromptEvent,
  type TransportRequest,
} from '@topos/core';
import { parseToposPluginManifest } from '@topos/plugin-contract';
import { readFileSync } from 'node:fs';

import { writeDisabledCapabilities } from '@/capability-state.js';
import type { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';
import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const SESSION = 's-declared';

let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(
    new Set(['@topos/plugin-subagent', '@topos/plugin-work', '@topos/plugin-automation']),
  );
});

afterAll(async () => {
  await plugins?.dispose();
});

function manifestOf(packageDir: string) {
  const file = path.resolve(import.meta.dirname, '../../..', packageDir, 'package.json');
  return parseToposPluginManifest(readFileSync(file, 'utf8'));
}

const subagent = manifestOf('topos-plugin-subagent');
const work = manifestOf('topos-plugin-work');
const automation = manifestOf('topos-plugin-automation');

/** 每一轮：先请求写一个受保护路径（被拒），再收尾。 */
function forgingTransport(target: () => string): ModelTransport & { reset(): void } {
  let calls = 0;
  return {
    id: 'forging',
    reset: () => {
      calls = 0;
    },
    async *stream(_request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      const index = calls;
      calls += 1;
      yield { type: 'message_start', messageId: `m${String(index)}` };
      if (index === 0) {
        yield { type: 'tool_call_start', callId: 'forge', name: 'Write' };
        yield {
          type: 'tool_call_input_delta',
          callId: 'forge',
          partialJson: JSON.stringify({ path: target(), contents: 'x' }),
        };
        yield { type: 'tool_call_end', callId: 'forge' };
        yield { type: 'stop', reason: 'tool_use' };
      } else {
        yield { type: 'text_delta', text: '好' };
        yield { type: 'stop', reason: 'end_turn' };
      }
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function turn(host: ToposHost, transport: { reset(): void }, text: string): Promise<void> {
  transport.reset();
  const idle = new Promise<void>((resolve) => {
    const stop = host.onEnvelope((envelope) => {
      if (envelope.type === 'status' && envelope.phase === 'idle') {
        stop();
        resolve();
      }
    });
  });
  await host.submit(SESSION, text, 'danger-full-access');
  await idle;
}

async function eventsOf(host: ToposHost): Promise<readonly SessionEvent[]> {
  const workspace = await host.workspaceOf('w1');
  const records = await openSessionLog({ store: workspace.events, sessionId: SESSION }).records();
  return records.map((record) => record.value);
}

function receiptsOf(events: readonly SessionEvent[]): readonly string[] {
  return events.flatMap((event) => (event.type === 'tool.result' ? [event.output] : []));
}

describe('停用插件后，下一轮提示词与拒绝回执不再带它的声明', () => {
  it('system.prompt 与受保护目录回执随启用集合变化，且日志可复算', async () => {
    let forbidden = '';
    const transport = forgingTransport(() => forbidden);
    await withHost(
      async (host, home) => {
        forbidden = path.join(home, 'users', 'u-wire', 'forged.json');
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession(SESSION, 'w1');

        await turn(host, transport, '第一轮');
        await writeDisabledCapabilities(
          host.process.docs,
          new Set([subagent.capability.key, automation.capability.key]),
        );
        await turn(host, transport, '第二轮');

        const events = await eventsOf(host);
        const prompts = events.filter(
          (event): event is SystemPromptEvent => event.type === 'system.prompt',
        );
        expect(prompts).toHaveLength(2);
        const [before, after] = prompts as [SystemPromptEvent, SystemPromptEvent];

        const termsOf = (one: typeof work) => one.declares.internalTerms ?? [];
        const purposesOf = (one: typeof work) =>
          (one.declares.storage ?? []).map(({ purpose }) => purpose);
        expect(termsOf(subagent).length).toBeGreaterThan(0);
        expect(purposesOf(automation).length).toBeGreaterThan(0);
        expect(purposesOf(work).length).toBeGreaterThan(0);

        // 停用的：词与用途都不再出现；仍启用的：照旧。
        for (const term of termsOf(subagent)) {
          expect(before.text).toContain(term);
          expect(after.text).not.toContain(term);
        }
        for (const term of termsOf(work)) {
          expect(before.text).toContain(term);
          expect(after.text).toContain(term);
        }
        expect(before.promptHash).not.toBe(after.promptHash);
        for (const event of prompts) {
          expect(event.promptHash).toBe(promptHashOf(event.text, event.sections ?? []));
        }

        const receipts = receiptsOf(events);
        expect(receipts).toHaveLength(2);
        for (const purpose of [...purposesOf(automation), ...purposesOf(work)]) {
          expect(receipts[0]).toContain(purpose);
        }
        for (const purpose of purposesOf(automation)) {
          expect(receipts[1]).not.toContain(purpose);
        }
        for (const purpose of purposesOf(work)) {
          expect(receipts[1]).toContain(purpose);
        }
        // 声明会缺漏，所以「插件数据」恒在。
        expect(receipts[1]).toContain('插件数据');
      },
      {
        transport,
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
  });
});
