/**
 * **成员写黑板，署的是它自己的名字。**
 *
 * ## 这一条是"派生运行自己装工具"的真正价值所在
 *
 * 黑板署名取的是**注入的身份**（`tools.ts` 的 `by = actor.member ?? actor.team`），
 * 而那个 `actor` 在造工具的那一刻就烘焙进了闭包。`memberAgentConfig` 通过
 * `memberExtensions` 把身份换成 `{ role: 'member', member: <名字> }`——但那次替换
 * **只有在这次派生运行自己造工具时才生效**。
 *
 * 曾经的形状是把团长装好的工具对象按白名单裁一遍交下去，于是成员端着的是团长那一对
 * 黑板工具：`actor = { team: 'delivery', role: 'leader' }`、`member` 为 undefined，
 * 成员写的每一条都署成「delivery」。后果不是报错，是**黑板上所有条目看起来出自
 * 同一个人**，而 `blackboard_read({ by: '审阅' })` 一条都取不到。
 *
 * ## 为什么断"执行一次"而不是断配置字段
 *
 * 身份是烘焙进工具实例的。`memberExtensions` 把配置里那个键改对了，看配置永远是绿的
 * ——那正是这个洞能存在的原因。唯一分得出真假的判据是**真的调一次那个工具，看黑板上
 * 落下的 `by` 是什么**。
 *
 * ## 这一份的区分力到哪儿为止（如实说）
 *
 * 把预置那一刀加回去、但**不**把团长的工具交下来时，这两条仍然是绿的——那时成员的
 * 工具表是空的，扩展照样会在成员这次运行里补出一对署名正确的黑板工具。要让旧形状
 * 真的复活，得先把 `inheritedTools` 加回 `memberAgentConfig` 第四个参数的类型——今天
 * 它是 `Pick<MemberStarterOptions, 'extraWritableRootsByMode'>`，只收得下分档写根那一格，
 * 收不下工具表，而唯一那个生产调用点交下去的也只有那一格。第三条断的是**实例本身不是
 * 同一个对象**，那一条对"端了父运行的工具过来"这件事是直接的。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { memberAgentConfig } from '@/member';
import type { TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

import type { AgentConfig } from '@core/composition/agent';
import type { ResolvedExpert } from '@core/expert/types';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const MEMBER_NAME = '审阅';

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: MEMBER_NAME, expert: 'reviewer' }],
  charter: '把这次交付做完',
};

const EXPERT: ResolvedExpert = {
  name: 'reviewer',
  description: '只读审阅',
  mode: 'read-only',
  tier: 'balanced',
  toolNames: ['Read'],
};

/** 一块记账用的黑板替身：只要记住每一条是谁写的。 */
function board() {
  const posted: { by: string; topic: string }[] = [];
  return {
    posted,
    port: {
      write: async ({ by, topic }: { by: string; topic: string; content: string }) => {
        posted.push({ by, topic });
        return { by, topic, seq: posted.length };
      },
      read: async () => [],
    },
  };
}

function baseOf(blackboard: unknown): AgentConfig {
  return {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...wiring({
      team: {
        actor: { team: TEAM.name, role: 'leader' },
        config: TEAM,
        blackboard,
      } as never,
    }),
  } as never as AgentConfig;
}

async function writeOnce(
  config: AgentConfig,
  agentOf: (one: AgentConfig) => {
    tools: readonly { name: string; execute: (input: unknown) => Promise<unknown> }[];
  },
) {
  const tool = agentOf(config).tools.find((one) => one.name === 'blackboard_write');
  if (tool === undefined) {
    throw new Error('这次装配里没有 blackboard_write，用例什么都没测到');
  }
  await tool.execute({ topic: 'w-1', content: '看过了' });
}

describe('黑板署名', () => {
  it('团长写的署团队名——对照组，证明署名这件事真的在发生', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const { posted, port } = board();
    const base = baseOf(port);

    await writeOnce(base, (one) => fixture!.agent(one as never) as never);

    expect(posted.map((one) => one.by)).toEqual([TEAM.name]);
  });

  it('成员写的署成员自己的名字，不是团队名', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const { posted, port } = board();
    const base = baseOf(port);

    const config = memberAgentConfig(base, TEAM.members[0] as never, EXPERT, {});
    await writeOnce(config, (one) => fixture!.agent(one as never) as never);

    expect(posted.map((one) => one.by)).toEqual([MEMBER_NAME]);
  });

  /**
   * **成员端的不是团长那一个对象。**
   *
   * 上面两条断的是行为，这一条断的是来源：一旦有人把"父运行装好的工具对象交下来"
   * 那条路重新接上，这一条当场红——而署名那两条在部分形态下还会绿。
   */
  it('成员那把黑板工具是它自己造的，不是团长那一把', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const { port } = board();
    const base = baseOf(port);
    const leaderTool = fixture
      .agent(base as never)
      .tools.find((one) => one.name === 'blackboard_write');

    const config = memberAgentConfig(base, TEAM.members[0] as never, EXPERT, {});
    const memberTool = fixture
      .agent(config as never)
      .tools.find((one) => one.name === 'blackboard_write');

    expect(leaderTool).toBeDefined();
    expect(memberTool).toBeDefined();
    expect(memberTool).not.toBe(leaderTool);
  });
});
