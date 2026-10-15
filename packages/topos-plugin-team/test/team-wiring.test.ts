/**
 * 团队身份要**真的走到工具面**（P7 `topos-workflow-team` §7.7）。
 *
 * 这条接线有一个特别的失效方式：`work-tools.ts` 的编排权闸门是**可选参数**
 * （`WorkToolsOptions.team`）。组合根不传它，闸门永远拿到 `undefined`，于是
 * `team/authority.ts` 那一整套判定连同它三十多条用例**全部照常绿**，而装配出来的
 * agent 里编排权是死的。单元测试在这种失效下一条都不会红——它们直接调判定函数，
 * 根本不经过组合根。
 *
 * 所以本文件的判据一律是**装配出来的东西**：工具表里有什么、经工具面发一次调用
 * 得到什么。不调 `authorize`、不调 `createWorkTools`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createAgent } from '@core/composition/agent';
import { createToolSuite } from '@core/composition/tools';
import { SUBAGENT_CONFIG_KEY, SUBAGENT_TOOL_NAMES } from '@topos/plugin-subagent';
import { WORK_CONFIG_KEY, workRunContribution } from '@topos/plugin-work';
import { resolveExpert } from '@topos/core';
import type { Tool } from '@core/tools/types';

import { TEAM_ADMIN_TOOL_NAMES } from '@/admin-tools';
import { memberAgentConfig } from '@/member';
import { TEAM_MEMBER_PROMPT_FLAG, TEAM_PROMPT_FLAG, teamWorkContribution } from '@/runtime';
import { TEAM_TOOL_NAMES } from '@/tools';
import { MEMBER_ASSIGNEE_KIND, type TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;
let runtimeClose: (() => Promise<void> | void) | undefined;

afterEach(async () => {
  await runtimeClose?.();
  await fixture?.cleanup();
  fixture = undefined;
  runtimeClose = undefined;
});

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'tech-lead',
  members: [
    { name: 'fe', expert: 'frontend-expert' },
    { name: 'be', expert: 'backend-expert' },
  ],
  charter: '把这次交付做完',
};

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
} as const;

/**
 * 一份**确实配了子代理**的配置。「成员不许派子代理」那条禁令要挡的正是它，
 * 而不是"本来就没配"——少了这一层，那几条用例在"子代理整个没装配"时也全绿。
 */
const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as never;

const MEMBER_ACTOR = { team: 'delivery', role: 'member', member: 'fe' } as const;
const LEADER_ACTOR = { team: 'delivery', role: 'leader' } as const;

function memberConfig(extra: Record<string, unknown> = {}) {
  return { ...BASE, ...wiring({ team: { actor: MEMBER_ACTOR, config: TEAM }, ...extra }) };
}

function leaderConfig(extra: Record<string, unknown> = {}) {
  return { ...BASE, ...wiring({ team: { actor: LEADER_ACTOR, config: TEAM }, ...extra }) };
}

/** 单人会话：装了工作项面，但没有团队。 */
function soloConfig(extra: Record<string, unknown> = {}) {
  return { ...BASE, ...wiring(extra) };
}

function toolNamed(tools: readonly Tool[], name: string): Tool {
  const found = tools.find((tool) => tool.name === name);
  if (found === undefined) {
    throw new Error(`工具表里没有 ${name}：${tools.map((tool) => tool.name).join(' / ')}`);
  }
  return found;
}

async function attachedMemberConfig(): Promise<Record<string, unknown>> {
  const base = memberConfig();
  const contribution = workRunContribution();
  const materialized = await contribution.materialize({
    workspace: fixture!.workspace,
    experts: fixture!.workspace.experts,
    expertPackages: [],
    model: {},
    policy: {},
  });
  const provider = {
    create: () => ({
      executors: { [MEMBER_ASSIGNEE_KIND]: { start() {} } },
      coordination: teamWorkContribution({ actor: MEMBER_ACTOR, config: TEAM }),
      dispose() {},
    }),
  };
  const attachment = await contribution.attach?.({
    run: fixture!.run,
    config: {
      ...base,
      extensions: {
        ...base.extensions,
        ...materialized.extensions,
      },
    },
    environment: {},
    input: async () => ({ outcome: 'cancelled' }),
    events: () => undefined,
    extensionSlots: {
      consumers: () => [
        {
          owner: { id: '@fixture/team', version: '1.0.0', generation: 1 },
          value: () => provider,
          release() {},
        },
      ],
    },
  });
  if (attachment === undefined) {
    throw new Error('Work 运行附件没有创建');
  }
  runtimeClose = attachment.close;
  return attachment.config as Record<string, unknown>;
}

describe('团队身份真的走到了工具面', () => {
  it('成员经装配好的 work_create 指派他人 → 被编排权拒掉', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const suite = createToolSuite(fixture.run, (await attachedMemberConfig()) as never);

    const result = await toolNamed(suite.tools, 'work_create').execute(
      { id: 'out-1', title: '让后端去做', assignee: 'member', member: 'be' },
      suite.context,
    );

    // 判据是**结构化的码**：工具自判的入参错误从不把它写进正文，只有编排权的
    // 拒绝会。这一条同时证明了判定发生在 `team/authority.ts` 那一侧。
    expect(result.ok).toBe(false);
    expect(result.output).toContain('not-authorized');
  });

  /**
   * **对照组**：没有这一条，上一条在"`work_create` 整个坏了"时也成立。
   *
   * 外置之后这条对照变强了一层：不带团队时 `member` 这个取值**根本不存在**
   * （那一支执行者是团队经 `teamWorkContribution` 贡献进来的），于是同一次调用仍然被拒，
   * 但**拒它的是入参校验，不是编排权**。因此判据分成两半：拒绝理由里不许有编排权的码，
   * 而一次表达得出来的建项照常成功。
   */
  it('不给 team 就一次编排权判定都不做——拒绝也不是编排权拒的，且照常建得出项', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const suite = createToolSuite(fixture.run, soloConfig());
    const create = toolNamed(suite.tools, 'work_create');

    const outsourced = await create.execute(
      { id: 'out-1', title: '让后端去做', assignee: 'member', member: 'be' },
      suite.context,
    );
    const plain = await create.execute({ id: 'out-2', title: '自己做' }, suite.context);

    expect(outsourced.ok).toBe(false);
    expect(outsourced.output).not.toContain('not-authorized');
    expect(plain.ok).toBe(true);
  });

  it('黑板跟着团队走：给了才有，不给一个都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const withTeam = createToolSuite(fixture.run, memberConfig()).tools.map((tool) => tool.name);
    const solo = createToolSuite(fixture.run, soloConfig()).tools.map((tool) => tool.name);

    for (const name of TEAM_TOOL_NAMES) {
      expect(withTeam).toContain(name);
      expect(solo).not.toContain(name);
    }
  });
});

/**
 * **管理面的装配条件与黑板相反**（`topos-team-runtime` tasks 5.5）。
 *
 * 黑板跟着团队走；召集与组建这两个要在"还没有团队"的时候就在——跟着团队装的话，
 * 模型永远召集不了第一个团队，而这正是用户实测撞上的那句「llm 说没有 team 这个专家」。
 */
describe('团队管理面：还没有团队时也要在，成员身份下一个都不许有', () => {
  /** 一份**写得进**的团队来源：`team_create` 要 `save`，只读来源会如实报"不支持"。 */
  const teamFiles = new Map<string, string>();
  const ADMIN = {
    teams: {
      list: async () => [...teamFiles.keys()],
      load: async (name: string) => teamFiles.get(name) ?? null,
      save: async (name: string, text: string) => void teamFiles.set(name, text),
    },
    select: async () => {},
  } as never;

  it('单人会话里就有 team_start / team_create——第一个团队要从这里召集', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createToolSuite(fixture.run, soloConfig({ admin: ADMIN })).tools.map(
      (tool) => tool.name,
    );

    for (const name of TEAM_ADMIN_TOOL_NAMES) {
      expect(names).toContain(name);
    }
  });

  it('装配点没给 select 就整块不装——命令行那种一次性运行不该有这条路', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createToolSuite(fixture.run, soloConfig()).tools.map((tool) => tool.name);

    for (const name of TEAM_ADMIN_TOOL_NAMES) {
      expect(names).not.toContain(name);
    }
  });

  /**
   * 一个成员改得了阵容或换得了团队，编排权就整条绕过去了：它可以把自己换进一个
   * 只有自己的团队，然后给"所有人"派活。与「成员不能派子代理」是同一条裁决——
   * 而且同样必须是**表达不出来**，不是提示词里说了别干。
   */
  it('成员身份下两个都不在，哪怕装配点给了 select', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createToolSuite(fixture.run, memberConfig({ admin: ADMIN })).tools.map(
      (tool) => tool.name,
    );

    for (const name of TEAM_ADMIN_TOOL_NAMES) {
      expect(names).not.toContain(name);
    }
  });

  /**
   * **接线才是这条路唯一会断的地方。**
   *
   * `expert_create` 要往工作区里写一份专家配置，而组合根交给它的 `workspace.experts`
   * 是一层叠加来源（工作区 > 用户级 > 包自带）。写入能力若在叠加那一层被丢掉，
   * 单元测试一条都不会红——它们注入的是自己那份可写的假来源。
   */
  it('expert_create 真的落进这个工作区，落完 team_create 当场就认得它', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const suite = createToolSuite(fixture.run, soloConfig({ admin: ADMIN }));

    const made = await toolNamed(suite.tools, 'expert_create').execute(
      { name: 'auditor', description: '审计员：只核对，不改。', tools: ['Read', 'Grep'] },
      suite.context,
    );
    const team = await toolNamed(suite.tools, 'team_create').execute(
      {
        name: 'audit',
        description: '审计小队',
        charter: '把边界逐条核一遍。',
        leader: 'auditor',
        members: [{ name: '核对', expert: 'auditor' }],
      },
      suite.context,
    );

    // 第二步是判据的关键：它走的是 `assertTeamExpertsExist`，而那份名单来自真来源。
    expect([made.ok, team.ok], `${made.output} | ${team.output}`).toEqual([true, true]);
  });

  /**
   * **带着团队的团长也没有。** 从前团长照常有（「禁的是成员，不是团队里不许换人」），
   * 于是 `64-team-admin.md`（教何时组队、怎么召集）与 `68-team.md`（禁止重新判断是否
   * 需要团队）同一轮进提示词，工具表里又真有 `team_start`——团队在用户发消息前已经选定，
   * 换团队是用户在界面上做的事。判据与 `teamPromptFlags` 的 `teamAdmin` 同一个。
   */
  it('带着团队的团长也没有——换团队是用户在界面上做的事，不是团长的', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createToolSuite(fixture.run, leaderConfig({ admin: ADMIN })).tools.map(
      (tool) => tool.name,
    );

    for (const name of TEAM_ADMIN_TOOL_NAMES) {
      expect(names).not.toContain(name);
    }
    // 对照：黑板照常在，证明这确实是一次带着团队的装配。
    for (const name of TEAM_TOOL_NAMES) {
      expect(names).toContain(name);
    }
  });
});

describe('成员装不上子代理工具面', () => {
  /**
   * **禁令的落点变了，判据跟着挪到那一层。**
   *
   * 它此前住在 core 的 `memberOf(config)`：`createAgent` 看见 `team.actor.role === 'member'`
   * 就整块不装子代理面。两块各自外置之后 core 不再认识"团队"这个词，而这条规矩的**主人
   * 是团队**（裁决原话——子代理「是按成员数展开的扇出，正是编排权要防的东西」）。
   * 于是它由 `memberAgentConfig` 把子代理那个配置键**整个删掉**来兑现。
   *
   * 因此判据不能再是"给一份带成员身份的配置，`createAgent` 出来没有那三个工具"——
   * 那条现在**恒假**（成员身份只影响管理面）。判据要落在**产线真正会走的那条路**上：
   * 成员的运行配置一律出自 `memberAgentConfig`，断言它交出来的那一份装不出子代理面。
   *
   * 这一挪同时把用例变强了：它此前测的是一个中间状态（角色字段），现在测的是
   * "成员那次运行真的没有这几个工具"。
   */
  async function expertOf(fixture: AgentFixture) {
    return resolveExpert({
      name: 'frontend-expert',
      source: {
        list: async () => ['frontend-expert'],
        load: async () =>
          JSON.stringify({
            name: 'frontend-expert',
            description: '前端',
            tools: ['Read', 'Write', 'subagent_start'],
            mode: 'workspace-write',
          }),
      },
      knownToolNames: ['Read', 'Write', 'subagent_start', ...TEAM_TOOL_NAMES],
    }).then((expert) => ({ expert, fixture }));
  }

  it('成员那次运行装不出子代理面，哪怕团长那份配置把子代理配全了', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const leader = leaderConfig({ subagent: SUBAGENT });
    const { expert } = await expertOf(fixture);

    const derived = memberAgentConfig(leader as never, TEAM.members[0] as never, expert, {});
    const names = createAgent(fixture.run, derived).tools.map((tool) => tool.name);

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(names).not.toContain(name);
    }
  });

  /**
   * **两道闸，各杀各的变异体——它们不是重复判定。**
   *
   * `memberAgentConfig` 对子代理做了两件事：把配置键**整个删掉**，以及把那三个工具名
   * 从白名单里剔掉。变异检验逼出来的：只断"工具表里没有它们"的话，**删配置键那一刀
   * 单独拆掉全绿**（剔名字那一刀顺手把结果盖住了）。
   *
   * 两刀各守一件事：
   *
   *  - **删键**挡的是"整块能力压根不装"——没有账本、没有收件箱、没有步首那条拦截器、
   *    收场时也不必等。留着键只是让工具在出口被裁掉，而**机器照样造了一遍**。
   *  - **剔名字**挡的是一条更窄但更险的路：白名单里写了 `subagent_start` 的专家，会把
   *    团长那个**已经造好的**工具对象顺着 `tools:` 原样带进成员的工具表——那时删没删键
   *    都不管用，因为它根本不需要再装一次。
   *
   * 于是判据也分两层：这一条断**配置**，下一条断**模型请求里那张表**。
   */
  it('成员那份配置里根本没有子代理这个键——机器一次都不该造', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const leader = leaderConfig({ subagent: SUBAGENT });
    const { expert } = await expertOf(fixture);

    const derived = memberAgentConfig(leader as never, TEAM.members[0] as never, expert, {});

    // 防空头支票：团长那一份**确实配了**子代理，禁令要挡的正是它。
    expect(Object.keys((leader as { extensions: object }).extensions)).toContain(
      SUBAGENT_CONFIG_KEY,
    );
    expect(Object.keys(derived.extensions ?? {})).not.toContain(SUBAGENT_CONFIG_KEY);
    // 别的键一个都不许连坐删掉——工作项、团队身份都还得在。
    expect(Object.keys(derived.extensions ?? {})).toContain(WORK_CONFIG_KEY);
  });

  it('成员配置把宿主预先算好的主理人提示词标志换成成员标志', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const leader = {
      ...leaderConfig(),
      promptContext: {
        flags: { [TEAM_PROMPT_FLAG]: true, [TEAM_MEMBER_PROMPT_FLAG]: false, unrelated: true },
      },
    };
    const { expert } = await expertOf(fixture);

    const derived = memberAgentConfig(leader as never, TEAM.members[0] as never, expert, {});

    expect(derived.promptContext?.flags).toMatchObject({
      [TEAM_PROMPT_FLAG]: false,
      [TEAM_MEMBER_PROMPT_FLAG]: true,
      unrelated: true,
    });
  });

  it('团长照常有——禁的是成员的扇出，不是子代理这件事本身', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, leaderConfig({ subagent: SUBAGENT }) as never).tools.map(
      (tool) => tool.name,
    );

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(names).toContain(name);
    }
  });

  it('单人会话照常有——没有团队就没有编排权可言', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const names = createAgent(fixture.run, soloConfig({ subagent: SUBAGENT }) as never).tools.map(
      (tool) => tool.name,
    );

    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(names).toContain(name);
    }
  });
});
