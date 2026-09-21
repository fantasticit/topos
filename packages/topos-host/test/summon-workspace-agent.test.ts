/**
 * **工作区里自建的 Agent 也召唤得下去**（`topos-agent-identity`）。
 *
 * ## 这一条补的是那个口子的另一半
 *
 * 自建 Agent 进目录那一刀只做到了「列得出、点得开、落得了盘」：`summon.select`
 * 认它，会话文档里也确实躺着它的引用。但装配那一侧（`run-wiring-team.ts` 的
 * `summonOf`）只问 `summonedPackageOf`——查不到就抛 `SUMMON_NOT_FOUND`，而附的那句
 * 「它已不在本机上，多半来自一个已被移除的插件」对着一位好端端躺在
 * `<工作区>/agents/` 下的 Agent 是**错的**：用户照它去装插件，永远解决不了。
 *
 * ## 判据为什么落在「模型收到了什么」上
 *
 * 只断言 `summonOf` 不抛，一份把 `persona` 填成 `undefined` 的实现照样能过——而那
 * 正是这条链最怕的形态：界面上挂着那枚芯片、模型收到的却是宿主的人格，**一个字
 * 都不报错**（`prebuilt-expert-persona.test.ts` 为同一件事写过同样两条断言）。
 * 因此第一条用例走一次真的运行，两头都判：它自己的正文在，宿主那句不在。
 *
 * ## 措辞不进断言
 *
 * 那句拒绝要满足 `rules/user-facing-copy.md` 的三段式，但用例**不许断具体文案**
 * （`topos/no-presentation-assertion` 那条规则自己写着：断文案的用例会把一次正常的
 * 措辞改进变成一片红）。守得住的是**结构**——三段都在、拼起来就是那句话、且它点名的
 * 是出问题的那一位。措辞本身由人审。
 */
import path from 'node:path';

import type {
  LoadedExpertPackage,
  ModelStreamChunk,
  ModelTransport,
  TransportRequest,
  WorkspaceContext,
} from '@topos/core';
import { describe, expect, it } from 'vitest';

import { BRAND_NAME } from '@/brand.js';
import type { ToposHost } from '@/host.js';
import { isHostError } from '@/errors.js';
import { summonNotFoundCopy, summonNotFoundMessage, summonOf } from '@/run-wiring-team.js';
import type { WiringInput } from '@/run-wiring-types.js';
import { writeSessionSummon } from '@/session-team.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

/** 这一位的正文。**取一句谁也不会顺手写出来的**，免得撞上提示词里别处的字。 */
const OWN_PERSONA = '你是砚舟，这个工作区自建的接口契约审阅者。';
/** 宿主的 `prompts/05-persona.md` 那一节。被替换掉之后它一个字都不该在。 */
const HOST_PERSONA = `你是 **${BRAND_NAME}，用户的智能管家**`;

const PROFILE = {
  id: 'ws-contract-reviewer',
  displayName: '接口契约审阅者',
  description: '审阅接口契约与变更影响面',
  instructions: OWN_PERSONA,
  /** **与 `id` 刻意不同**：`AgentDefinition.name` 取的是这一格，不是档案标识。 */
  expert: 'contract-reviewer',
  tools: ['read_file'],
  runtime: { kind: 'topos' },
};

async function writeProfile(
  workspace: WorkspaceContext,
  profile: Record<string, unknown>,
): Promise<void> {
  await workspace.process.docs.write(
    path.join(workspace.scope.paths.dir, 'agents', `${String(profile.id)}.json`),
    JSON.stringify(profile),
  );
}

/**
 * **只填 `summonOf` 读得到的那三样**（`host.env` / `workspace` / `sessionId`）。
 *
 * 补齐整份 `WiringInput` 只会让「这条用例在问什么」淹在噪音里；读不到的字段一旦
 * 被读，类型转换会当场以 `undefined` 炸掉，不会静默给出一个错误答案
 * （`app-theme-config.test.ts` 同一条写法）。
 */
function wiringInputOf(
  host: ToposHost,
  workspace: WorkspaceContext,
  sessionId: string,
): WiringInput {
  return { host, workspace, sessionId } as unknown as WiringInput;
}

/** `summonedPackageOf` 只读 `manifest.id` / `manifest.kind`，`summonOf` 另取 `roster.lead`。 */
function fakePackage(id: string, lead: Record<string, unknown>): LoadedExpertPackage {
  return { manifest: { id, kind: 'agent' }, roster: { lead } } as unknown as LoadedExpertPackage;
}

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'summon-workspace-agent',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: `m${String(requests.length)}` };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

function systemTextOf(request: TransportRequest | undefined): string {
  const system = request?.messages.find((message) => message.role === 'system');
  return system === undefined ? '' : JSON.stringify(system);
}

/**
 * 带着这位自建 Agent 跑一轮，交回发给模型的那几次请求。
 *
 * **收场等的是相位，不是墙钟**：装配失败那一路发的是 `error`（`run-queue.ts`），
 * 正常跑完发的是 `idle`，两条都认——只认后者的话，红的那一轮会挂到超时才报，
 * 而失败信息将与真正的原因毫无关系。
 */
async function requestsOfSummonedRun(): Promise<readonly TransportRequest[]> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
      await provisionModel(host);
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeProfile(workspace, PROFILE);
      await host.createSession('s-ws-agent', 'w1');
      await writeSessionSummon(workspace, 's-ws-agent', { kind: 'expert', id: PROFILE.id });
      await new Promise<void>((resolve) => {
        let running = false;
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type !== 'status') {
            return;
          }
          if (envelope.phase === 'running') {
            running = true;
          }
          if (envelope.phase === 'error' || (running && envelope.phase === 'idle')) {
            stop();
            resolve();
          }
        });
        /*
         * 装配失败那一路上面那个监听器已经认了（`error` 相位），这里再接一次是为了
         * 不让它同时变成一条未处理的拒绝——那会在红的那一轮多出一段与判据无关的噪音。
         */
        void host
          .submit('s-ws-agent', '看一下这次接口变更', 'workspace-write')
          .catch(() => undefined);
      });
    },
    { transport },
  );
  return transport.requests;
}

describe('召唤装配：工作区自建的 Agent', () => {
  it('召唤下去之后，这一轮的系统提示词是它自己的正文，宿主那句人格已经不在', async () => {
    const requests = await requestsOfSummonedRun();
    const system = systemTextOf(requests[0]);

    // 先坐实那次请求真的发生过：抛在装配里的话，下面两条会对着空串成立一条、红一条。
    expect(requests).toHaveLength(1);
    expect(system).toContain(OWN_PERSONA);
    // **替换而不是追加**：宿主那一节被剔出装配面，不是躺在它旁边。
    expect(system).not.toContain(HOST_PERSONA);
  });

  it('人格的每一格都来自那份档案：正文是 instructions，名字是 expert', async () => {
    await withHost(async (host: ToposHost) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeProfile(workspace, PROFILE);
      await writeSessionSummon(workspace, 's1', { kind: 'expert', id: PROFILE.id });

      const facts = await summonOf(wiringInputOf(host, workspace, 's1'), []);

      expect(facts.persona).toEqual({
        /* 出处指到那份档案本身：它整份进 `system.prompt` 事件，排障靠它归因。 */
        source: path.join(workspace.scope.paths.dir, 'agents', `${PROFILE.id}.json`),
        /*
         * **`name` 是派活时用的那个专家名，不是档案标识**——与目录那一侧的 `lead`
         * 逐字同一条（`summon.ts` 的 `agentProfileListingOf`）。
         */
        name: PROFILE.expert,
        description: PROFILE.description,
        tools: PROFILE.tools,
        body: PROFILE.instructions,
      });
      expect(facts.ref).toEqual({ kind: 'expert', id: PROFILE.id });
    });
  });

  it('包与自建同名时包那一份赢——与目录那一侧逐字同一条裁决', async () => {
    await withHost(async (host: ToposHost) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeProfile(workspace, PROFILE);
      await writeSessionSummon(workspace, 's1', { kind: 'expert', id: PROFILE.id });
      const lead = {
        source: `${PROFILE.id}/agents/lead.md`,
        name: 'packaged-lead',
        description: '包里那一位',
        tools: [],
        body: '你是包里那一位。',
      };

      const facts = await summonOf(wiringInputOf(host, workspace, 's1'), [
        fakePackage(PROFILE.id, lead),
      ]);

      /*
       * 同名的两份召唤出来是同一个引用（`summon.select` 认的就是 id），用户没有任何
       * 办法判断该点哪一份。目录那一侧已经把包排在前面，装配这一侧必须同一个答案——
       * 两处不一致的现象是「卡片上写着包里那一位，开口说话的却是自建那一位」。
       */
      expect(facts.persona).toEqual(lead);
    });
  });

  it('两边都没有它时仍然以 SUMMON_NOT_FOUND 被拒，而那句话点名的是这一位', async () => {
    await withHost(async (host: ToposHost) => {
      await openWorkspace(host);
      const workspace = await host.workspaceOf('w1');
      await writeSessionSummon(workspace, 's1', { kind: 'expert', id: 'nobody-here' });

      const failure = await summonOf(wiringInputOf(host, workspace, 's1'), []).then(
        () => undefined,
        (error: unknown) => error,
      );

      expect(isHostError(failure)).toBe(true);
      expect((failure as { code?: string }).code).toBe('SUMMON_NOT_FOUND');
      // 点名的必须是出问题的那一位：只说「召唤的那位不在」的话，同时开着几条会话的
      // 用户不知道是哪一条坏了。
      expect(String((failure as Error).message)).toContain('nobody-here');
    });
  });

  /**
   * **三段式守结构，不守措辞**（`rules/user-facing-copy.md` §三）。
   *
   * 这条捞的是「有人删掉了其中一段」这一类：从前那句话只有前两段半——它说了发生
   * 什么、给了一个错误的原因（「多半来自一个已被移除的插件」），而对着一位自建
   * Agent，照那个原因去装插件永远救不了这条会话。
   */
  it('拒绝的那句话三段俱全，且拼起来就是抛出去的那一句', () => {
    const copy = summonNotFoundCopy('nobody-here');

    for (const segment of [copy.what, copy.why, copy.next]) {
      expect(segment.length).toBeGreaterThan(0);
    }
    expect(new Set([copy.what, copy.why, copy.next]).size).toBe(3);
    expect(copy.what).toContain('nobody-here');
    expect(summonNotFoundMessage('nobody-here')).toBe(`${copy.what}${copy.why}${copy.next}`);
  });
});
