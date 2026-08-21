/**
 * **接线**：技能这一块要从组合根一路走到模型看得见的地方。
 *
 * 四件事缺一不可——配置口袋、工具贡献、提示词目录、标志与**变量**。做了三件的
 * 失败形态各不相同，而只有一件是响的：
 *
 *  - 目录加了、标志没声明 → `UNKNOWN_FLAG`，整份系统提示词当场装不出来。**响的**。
 *  - 标志声明了、目录没加 → 那一节压根不在装配面里。`test/prompt-dirs.test.ts` 守它。
 *  - 键给了、工具贡献没给 → 提示词教模型用 `Skill`，工具表里没有。**不响**。
 *  - 前三件都做了、**变量漏递** → 那一节照常渲染，`{{skillCatalog}}` 被插件那句
 *    兜底话顶掉，模型"知道有技能这回事，但一个名字都看不到"。**同样不响**，
 *    而且是最难发现的一种：提示词长度、节清单、工具表三样全都对。
 *
 * 判据因此落在**传输层收到的那一次请求**上：工具表里有 `Skill`，系统消息正文里
 * 有包自带技能的名字。断 `HOST_PROMPT_DIRS` 或断 `skillPromptVars` 的返回值都不作数
 * ——那只能证明那个函数是对的。
 */
import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { SKILL_TOOL_NAME } from '@topos/plugin-skill';

import { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 一个不联网的端点：说一句话就收工，并把收到的请求留下来。 */
function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

/** 起一次真运行并等它落回 idle，交出模型收到的那一次请求。 */
async function requestSeenByModel(): Promise<TransportRequest | undefined> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-skill', 'w1');
      await host.submit('s-skill', '干点活', 'workspace-write');
      await new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
    },
    { transport },
  );
  return transport.requests[0];
}

describe('技能装到了模型面前', () => {
  it('工具表里有 Skill，系统提示词里有那份清单', async () => {
    const request = await requestSeenByModel();

    expect((request?.tools ?? []).map((tool) => tool.name)).toContain(SKILL_TOOL_NAME);
    // 包自带的那批（`@topos/plugin-skill` 的 `assets/skills/`）在一个全新工作区里就该看得见。
    const system = request?.messages.find((message) => message.role === 'system');
    expect(JSON.stringify(system ?? {})).toContain('reviewing');
  });

  /**
   * **技能正文不进提示词**——那会让按名加载这套机制失去意义，且每一份都挤占上下文。
   *
   * 与上一条同一次运行本可以合并，但两条守的是相反的方向：一条防"漏了"，
   * 一条防"灌多了"。合成一条时任何一侧变红都指向同一个用例名，查起来更慢。
   */
  it('技能正文一个字都不进提示词', async () => {
    const request = await requestSeenByModel();

    const system = request?.messages.find((message) => message.role === 'system');
    // `research/SKILL.md` 正文里的句子。
    expect(JSON.stringify(system ?? {})).not.toContain('二手来源之间互相印证');
  });
});
