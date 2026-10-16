/**
 * **团队那一节得说清团长具体怎么派活**，而不只是概念。
 *
 * 现场诊断（模型自己写的）：「团队机制里没有『派活给成员』的直接指令……`work_create` +
 * `assignee=member` 只能标记分配关系，不能触发执行」。这句话是错的——
 * `test/composition/team-dispatch-path.test.ts` 与
 * `packages/topos-host/test/work-executors-wire.test.ts` 两条用例证明那条路一直是通的。
 * 错的是提示词：模型自己给出了病因——「`subagent_start` 的说明写得很详细，而团队/黑板
 * 部分偏概念性，缺少『团长具体怎么操作』的步骤指引。**面对一个具体任务时，详细的那段
 * 总是赢过概念性的那段**」。于是它退回子代理，而子代理看不到黑板。
 *
 * 断言的形式与 `prompt-duplication-discipline.test.ts` 一致：**这一节进没进装配结果 +
 * 它有没有点到那个工具、那个入参、那个状态词的名字**，不断言措辞。点的名都是**标识**
 * ——改它们等于改契约。
 *
 * 最后一条是 `prompts/34-subagent.md` 那笔老账的机检形态：那一节曾写着一条模型执行不了的
 * 并发约束（`subagent_start` 根本没有 `parentId`），模型对着那句话空转推理。
 * 这里把团队节里**每一个下划线记号**绑到真的工具名 / 状态词 / 入参名上，
 * 任一边先改都会红。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, PROMPT_VAR_NAMES, promptFlagsOf } from '@core/composition';

import { memberWakeupTextOf } from '@/member-claim';
import { teamPromptVars } from '@/prompt';
import {
  TEAM_ADMIN_CONFIG_KEY,
  TEAM_CONFIG_KEY,
  TEAM_PROMPTS_DIR,
  teamPromptFlags,
  teamWorkContribution,
} from '@/runtime';
import { assemblePrompt, loadPromptSections } from '@core/prompt';
import { createNodePromptFileSystem } from '@core/node/prompt-fs';
import { SUBAGENT_CONFIG_KEY, SUBAGENT_TOOL_NAMES } from '@topos/plugin-subagent';
import { TEAM_TOOL_NAMES } from '@/tools';
import { createWorkTools, WORK_TOOL_NAMES } from '@topos/plugin-work';
import type { TeamConfig } from '@/types';
import type { WorkApplyResult, WorkStore } from '@topos/plugin-work';
import { WORK_STATUSES } from '@topos/plugin-work';

const CONFIG: TeamConfig = {
  name: 'solo',
  description: '一个人的团队',
  charter: '把稿子写出来。',
  leader: 'planner',
  members: [{ name: '撰稿', expert: 'writer', writable: true }],
};

/** 与 `agent.ts` 装配时同一套：缺变量 `renderTemplate` 会抛，所以这几个必须给全。 */
/* core 那一半从导出的闭集派生，理由见 `team-charter-in-prompt.test.ts`。 */
const BASE_VARS = {
  ...Object.fromEntries(PROMPT_VAR_NAMES.map((name) => [name, `<${name}>`])),
  skillCatalog: '（无）',
  expertCatalog: '（无）',
};

/**
 * `subagent` 给真即这次运行同时配了子代理面——团长手上有 `subagent_start`，
 * `68-team-subagent.md` 那一小节才装；缺省不配，与没装子代理插件的运行同形。
 */
async function assembleWith(team: TeamConfig | undefined, subagent = false, admin = false) {
  /*
   * **两个目录都要读**：core 的 `prompts/` 与本包的 `prompts/`。团队那两节已经跟着
   * 本包走了（`68-team.md` / `64-team-admin.md`），只读 core 的话下面那些断言全都在
   * 找一段根本没被装进来的文本——它们会红，但红的原因与被测行为无关。
   */
  const fs = createNodePromptFileSystem();
  const sections = [
    ...(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, TEAM_PROMPTS_DIR)),
  ];
  return assemblePrompt(sections, {
    flags: {
      ...promptFlagsOf({}),
      ...teamPromptFlags(
        team === undefined
          ? {}
          : {
              extensions: {
                [TEAM_CONFIG_KEY]: { actor: { team: team.name, role: 'leader' }, config: team },
                ...(subagent ? { [SUBAGENT_CONFIG_KEY]: {} } : {}),
                ...(admin ? { [TEAM_ADMIN_CONFIG_KEY]: {} } : {}),
              },
            },
      ),
    },
    vars: { ...BASE_VARS, ...teamPromptVars(team) },
  });
}

/** 只读模式：本文件一次 `execute` 都不调，要的只是**真工具的入参名**。 */
const IDLE_STORE: WorkStore = {
  load: async () => [],
  apply: async (): Promise<WorkApplyResult> => ({ ok: true, items: [], changed: [] }),
};

/**
 * `work_create` 的入参模式**按本次装配真的装着的执行者支现算**（D5 之后）。
 *
 * 因此这里必须把团队那份贡献并进去——不并的话 `member` 这个入参名压根不存在，
 * 而它正是这条用例要钉的东西：提示词点到的每一个入参，工具都得真有。
 * 顺带说明了那条贡献的价值：`member` 这个取值与它要带的字段**出自同一处**，
 * 少给贡献就等于让提示词教模型填一个工具不认识的字段。
 */
function schemaFieldsOf(toolName: string): readonly string[] {
  const contributed = teamWorkContribution({
    actor: { team: CONFIG.name, role: 'leader' },
    config: CONFIG,
  });
  const tool = createWorkTools({ store: IDLE_STORE, ...contributed }).find(
    (one) => one.name === toolName,
  );
  return Object.keys(tool?.inputSchema?.properties ?? {});
}

describe('团队节里的派活规程', () => {
  /**
   * **团队已经选定，不再判断要不要组队**——它的结构形态是：带着团队时组队那一节（64）
   * 不进装配结果、团长那一节（68）进，哪怕配置里同时还挂着管理面。两节同时在，必有一节
   * 教的是错的。
   */
  it('带着团队时团长那一节在、组队那一节不在，即使管理面配置也在', async () => {
    const withTeam = await assembleWith(CONFIG, false, true);
    const ids = withTeam.sections.map((section) => section.id);

    expect(ids).toContain('team');
    expect(ids).not.toContain('team-admin');
  });

  /**
   * **派发规程点得到派发的那件工具与它真有的入参**，名单上每一位的名字与稳定专家标识都
   * 渲染进了节——用户 @ 一位成员时，模型据以对上号的就是这两样。界面提交的引用记法
   * `@expert{…}` 是一个文法标识，与工具名同一档。
   */
  it('派发规程点到建项工具与指派入参，名单上每一位的名字与稳定标识都在节里', async () => {
    const withTeam = await assembleWith(CONFIG);
    const createFields = schemaFieldsOf(WORK_TOOL_NAMES[0]);

    expect(withTeam.text).toContain(WORK_TOOL_NAMES[0]);
    for (const field of ['assignee', 'member']) {
      expect(createFields).toContain(field);
      expect(withTeam.text).toContain(`\`${field}\``);
    }
    for (const member of CONFIG.members) {
      expect(withTeam.text).toContain(member.name);
      expect(withTeam.text).toContain(member.expert);
    }
    expect(withTeam.text).toContain('@expert{');
  });

  it('这一节进了装配结果，且点到派活要用的那两个工具', async () => {
    const withTeam = await assembleWith(CONFIG);
    const without = await assembleWith(undefined);

    expect(withTeam.sections.some((section) => section.id === 'team')).toBe(true);
    // work_create / work_update：派活与推进各一个，缺哪个模型都走不完这条路。
    expect(withTeam.text).toContain(WORK_TOOL_NAMES[0]);
    expect(withTeam.text).toContain(WORK_TOOL_NAMES[1]);
    // 不带团队时整节不渲染，这两个名字也就不该出现在任何地方。
    expect(without.text).not.toContain(WORK_TOOL_NAMES[0]);
  });

  /**
   * **「开工」这个概念从模型面消失了**（`topos-team-orchestration` D6）。
   *
   * 上一版这里断言的是相反的事：这一节必须点到 `in_progress`，因为"开工发生在
   * `work_update` 那一下"。三期之后那句话是假的——建项本身就是编排意图，运行时接过去
   * （`auto-dispatch.ts`）。留着它的后果比多一句废话严重：模型会照着去做一个**运行时
   * 已经做过**的动作，而那次调用要么是空操作，要么撞上一条它读不懂的拒绝。
   *
   * 判据钉在状态词这个**标识**上，不钉句子：`WORK_STATUSES` 里那个词改名，
   * 这条跟着走；提示词哪天又把它写回去，这条当场红。
   */
  it('不再教模型把项推到进行中——那是运行时的事', async () => {
    const withTeam = await assembleWith(CONFIG);

    expect(WORK_STATUSES).toContain('in_progress');
    expect(withTeam.text).not.toContain('in_progress');
  });

  /**
   * **提示词点到的每一个入参，`work_create` / `work_update` 都得真有。**
   * 这是 34-subagent.md 那笔老账的直接形态：一边改了、另一边没改，这条就红。
   *
   * 这张单子随 D5/D6 换了：`parentId` / `parallelChildren` 出去了（并发单位改成人之后
   * 不必再建并行容器），`dependsOn` / `hold` 进来了——它们是新规程里仅有的两个旋钮。
   */
  it('点到的入参名，是那两个工具真有的入参', async () => {
    const withTeam = await assembleWith(CONFIG);
    const createFields = schemaFieldsOf(WORK_TOOL_NAMES[0]);
    const updateFields = schemaFieldsOf(WORK_TOOL_NAMES[1]);

    for (const field of ['assignee', 'member', 'dependsOn', 'hold']) {
      expect(createFields, `work_create 得真有 ${field}`).toContain(field);
      expect(withTeam.text, `提示词得点到 ${field}`).toContain(field);
    }
    // 压着的那一项要放得下来，靠的是更新那一路的同一格入参。
    expect(updateFields).toContain('hold');
  });

  /**
   * 黑板是**收结论**的地方。两个工具与团队节同进同出（`promptFlagsOf`：没有团队就
   * 没有黑板），因此点它们的名字在任何装了这一节的配置里都成立。
   */
  it('点到黑板那两个工具的名字——结论从那里取', async () => {
    const withTeam = await assembleWith(CONFIG);

    for (const name of TEAM_TOOL_NAMES) {
      expect(withTeam.text).toContain(name);
    }
  });

  /**
   * **召集了团队就不要再用子代理做团队该做的事**：子代理看不到黑板，结论回不到团里。
   * 这句禁令要指名道姓——只说"别绕开团队"，模型下一步照样调那个工具。
   */
  /**
   * **提示词里出现的工具名必须在工具表里。** `subagent_start` 只在这次运行配了子代理面时
   * 才在团长手上，那句「团队的活别走子代理」就只在那时出现；没配时整份文本一个
   * `subagent_` 都不许有——否则模型会去找一件不存在的工具。
   */
  it('配了子代理面才点名 subagent_start，没配时一个子代理工具名都不出现', async () => {
    const withSubagent = await assembleWith(CONFIG, true);
    const without = await assembleWith(CONFIG, false);

    expect(withSubagent.text).toContain(SUBAGENT_TOOL_NAMES[0]);
    expect(withSubagent.sections.map((section) => section.id)).toContain('team-subagent');
    expect(without.sections.map((section) => section.id)).not.toContain('team-subagent');
    for (const name of SUBAGENT_TOOL_NAMES) {
      expect(without.text).not.toContain(name);
    }
  });

  /**
   * **「没有等成员的入口」这句话在新设计下是假的，必须从这一节里消失。**
   *
   * 它此前紧跟着一句「下一轮再看那一项的状态」——而收场条件已经改成「模型说完了
   * **且**这次派出去的人都回来了」（`composition/member-claim.ts` 的认领源 +
   * `agent.ts` 的 `settleMembers`）：成员一落终态，团长会被叫醒并拿到一条通知。
   *
   * **行为那一半的判据在别处**，且比文案更有区分力：
   * `test/composition/member-lifecycle.test.ts`「成员落终态把团长叫醒」断的是
   * `transport.requests.length` 真的变成 2——运行早收场的话第二次请求根本发不出去。
   * 这一条只守住"提示词别再说反话"。
   */
  it('不再声称没有等成员的入口——那句话与真实的收场条件相反', async () => {
    const withTeam = await assembleWith(CONFIG);

    expect(withTeam.text).not.toContain('没有等成员的入口');
    // 对照：这一节确实还在，只是那句话没了。
    expect(withTeam.sections.some((section) => section.id === 'team')).toBe(true);
  });

  /**
   * **提示词说的"去黑板取"，与运行时真发出去的那条唤醒通知必须点同一个工具名。**
   *
   * 唤醒是**信号不是管道**（D5：成员的结论不走父子直连通道），所以那条通知只说
   * 去哪儿取。两边各写一份的话，改一处措辞就会让模型收到一条指向不存在工具的指令。
   */
  it('唤醒通知点到的取结论工具，与这一节说的是同一个', async () => {
    const withTeam = await assembleWith(CONFIG);
    const wakeup = memberWakeupTextOf({ workId: 'w1', member: '撰稿', status: 'completed' });

    expect(TEAM_TOOL_NAMES).toContain('blackboard_read');
    expect(withTeam.text).toContain('blackboard_read');
    expect(wakeup).toContain('blackboard_read');
    expect(wakeup).toContain('w1');
  });

  /**
   * **每一个下划线记号都得指向真东西。** 这条是机检形态的老账：
   * 34-subagent.md 曾要求模型给 `subagent_start` 填一个它根本没有的 `parentId`，
   * 而模型对着那句话空转推理了整整一轮。
   */
  it('这一节里的下划线记号，全是真工具名或真状态词', async () => {
    const files = (await readdir(TEAM_PROMPTS_DIR)).filter((name) => name.startsWith('68-'));
    const body = (
      await Promise.all(files.map((name) => readFile(path.join(TEAM_PROMPTS_DIR, name), 'utf8')))
    ).join('\n');
    const allowed = new Set<string>([
      ...WORK_TOOL_NAMES,
      ...TEAM_TOOL_NAMES,
      ...SUBAGENT_TOOL_NAMES,
      ...WORK_STATUSES,
      ...schemaFieldsOf(WORK_TOOL_NAMES[0]),
      ...schemaFieldsOf(WORK_TOOL_NAMES[1]),
    ]);
    const tokens = body.match(/[a-z][a-z0-9]*(?:_[a-z0-9]+)+/g) ?? [];

    expect(tokens.length).toBeGreaterThan(0);
    expect(tokens.filter((token) => !allowed.has(token))).toEqual([]);
  });
});

describe('成员名单要说清"这位是谁在跑"', () => {
  /*
   * **实测事故**：团长面对一支含本机 Claude Code 与 Codex 的小队，名单上每行只有
   * 「名字 —— 稳定标识」外加一个「（可写）」。它无从判断这两位能不能联网、能不能跑命令，
   * 于是花了三十轮自己去抓网页，一条活都没派出去（会话 d6e54274 的原话是
   * 「专家里没有带联网检索的通用研究员……所以这次我自己主导检索与分析」）。
   *
   * 往提示词里再加一句祈使句解决不了这个：团长缺的是**事实**，不是更多命令。
   */
  it('给了运行环境时，它出现在成员那一行上', () => {
    const team: TeamConfig = {
      name: 'squad',
      description: '小队',
      leader: 'planner',
      charter: '把活干完',
      members: [
        { name: 'Claude Code', expert: 'local-claude-code', writable: true },
        { name: '审阅', expert: 'reviewer' },
      ],
    };

    const line = teamPromptVars(team, { 'local-claude-code': '本机 Claude Code' }).teamMembers;

    expect(line).toContain('本机 Claude Code');
    // 没有对应事实的那位不编一个——名单上多一句猜出来的话比少一句更坏。
    expect(line.split('\n')[1]).not.toContain('本机');
  });

  it('一份都没给时，名单与从前逐字相同', () => {
    const team: TeamConfig = {
      name: 'squad',
      description: '小队',
      leader: 'planner',
      charter: '把活干完',
      members: [{ name: '审阅', expert: 'reviewer' }],
    };

    expect(teamPromptVars(team).teamMembers).toBe(teamPromptVars(team, {}).teamMembers);
  });
});
