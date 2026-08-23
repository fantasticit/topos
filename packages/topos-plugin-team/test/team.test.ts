/**
 * 团队装配点（P7 `topos-workflow-team` §7.7）。
 *
 * 本文件钉的不是"能读出团长与成员"——那是 `test/team/parse.test.ts` 的事——而是
 * **召集一个团队时，配置错误会不会在召集那一刻就暴露**。
 *
 * 两道闸必须都在，且顺序不能反：
 *
 *  1. `assertTeamExpertsExist`：名字在不在。只要一份名单，最便宜。
 *  2. 逐个真解析每份专家配置：**名字在不代表那份配置能用**。只做第 1 步的话，
 *     一份 frontmatter/JSON 坏掉的专家配置会一路活到"团队已召集"之后才炸，
 *     那时错误现场是某个成员的第一步，与"团队配置写错了"隔着好几层。
 *
 * 因此这里**不替换解析**：`parseTeamConfig` / `resolveExpert` 走真的实现，替身只有
 * 两个窄来源（`TeamSource` / `ExpertSource`），它们各自只有 `load` / `list`。
 */
import { describe, expect, it } from 'vitest';

import { TeamCompositionError, TEAM_NOT_FOUND_CODE, loadTeam } from '@/load';
import { parseTeamConfig } from '@/parse';
import { ExpertError, type ExpertSource } from '@core/expert/types';
import { TeamError, type TeamSource } from '@/types';

/** 本次装配注册了的工具名全集。专家配置里的白名单要对着它校验。 */
const KNOWN_TOOLS = ['Read', 'Glob', 'Grep'] as const;

/** 一份合法的专家配置文本（真的 JSON，交给真的 `parseExpertConfig`）。 */
function expertText(name: string, overrides: Readonly<Record<string, unknown>> = {}): string {
  return JSON.stringify({
    name,
    description: `${name} 的职责`,
    tools: ['Read', 'Grep'],
    ...overrides,
  });
}

/** 名字对得上、但**内容坏掉**的配置：缺 `tools` 这个必填字段。 */
function brokenExpertText(name: string): string {
  return JSON.stringify({ name, description: `${name} 的职责` });
}

interface CountingExpertSource {
  readonly source: ExpertSource;
  /** 每个专家名被 `load` 了几次。重复解析是白付的代价，要数得出来。 */
  readonly loads: ReadonlyMap<string, number>;
}

function expertSource(files: Readonly<Record<string, string>>): CountingExpertSource {
  const loads = new Map<string, number>();
  return {
    loads,
    source: {
      load: (name: string) => {
        loads.set(name, (loads.get(name) ?? 0) + 1);
        return Promise.resolve(files[name] ?? null);
      },
      list: () => Promise.resolve(Object.keys(files).sort()),
    },
  };
}

/**
 * 一个假来源。收的仍然是 `TEAM.md` 文本——**解析必须真的发生**，否则这一组用例
 * 测的就只是"我传了什么就拿到什么"。来源现在吐配置，于是解析落在这里。
 */
function teamSource(files: Readonly<Record<string, string>>): TeamSource {
  return {
    load: (name: string) =>
      Promise.resolve(files[name] === undefined ? null : parseTeamConfig(files[name], name)),
    list: () => Promise.resolve(Object.keys(files).sort()),
  };
}

/** 一份合法的 `TEAM.md` 文本（真的走 `parseTeamConfig`）。 */
function teamText(options: {
  readonly name: string;
  readonly leader: string;
  /** `[成员名, 专家名]`。 */
  readonly members: readonly (readonly [string, string])[];
}): string {
  return [
    '---',
    `name: ${options.name}`,
    'description: 变更评审团',
    `leader: ${options.leader}`,
    '---',
    '',
    '## 团章',
    '',
    '目标：把每一个变更评到能上线。',
    '',
    '## 成员',
    '',
    ...options.members.map(([member, expert]) => `- ${member}: ${expert}`),
    '',
  ].join('\n');
}

/** 取回被拒的错误本身——只断言"拒了"会漏掉 code 这处契约。 */
async function rejected(run: Promise<unknown>): Promise<unknown> {
  try {
    await run;
  } catch (error) {
    return error;
  }
  throw new Error('期望召集失败，但它正常返回了——静默召集出一个残缺的团队正是本文件要防的事');
}

describe('召集一个配置完好的团队', () => {
  it('返回的就是解析出来的那一份：团长、成员名单、成员对应的专家都对得上', async () => {
    const experts = expertSource({
      'backend-expert': expertText('backend-expert'),
      'frontend-expert': expertText('frontend-expert'),
      'tech-lead': expertText('tech-lead'),
    });

    const config = await loadTeam('review-team', {
      experts: experts.source,
      knownToolNames: KNOWN_TOOLS,
      teams: teamSource({
        'review-team': teamText({
          leader: 'tech-lead',
          members: [
            ['前端', 'frontend-expert'],
            ['后端', 'backend-expert'],
          ],
          name: 'review-team',
        }),
      }),
    });

    expect(config.name).toBe('review-team');
    expect(config.leader).toBe('tech-lead');
    expect(config.members).toEqual([
      { name: '前端', expert: 'frontend-expert' },
      { name: '后端', expert: 'backend-expert' },
    ]);
    // 团章是全团唯一的共享真相，装配点不得把它丢掉。
    expect(config.charter).toContain('目标：把每一个变更评到能上线。');
  });
});

describe('引用了不存在的专家 → 召集就失败', () => {
  /** 团长写错与成员写错是两条不同的路，各测一次。 */
  const cases = [
    { where: '团长', leader: 'ghost-lead', member: 'frontend-expert', missing: 'ghost-lead' },
    { where: '成员', leader: 'tech-lead', member: 'ghost-member', missing: 'ghost-member' },
  ] as const;

  for (const { where, leader, member, missing } of cases) {
    it(`${where}引用的专家不存在时报错，说得出是哪个名字、以及已登记的有谁`, async () => {
      const experts = expertSource({
        'frontend-expert': expertText('frontend-expert'),
        'tech-lead': expertText('tech-lead'),
      });

      const error = await rejected(
        loadTeam('review-team', {
          experts: experts.source,
          knownToolNames: KNOWN_TOOLS,
          teams: teamSource({
            'review-team': teamText({ leader, members: [['前端', member]], name: 'review-team' }),
          }),
        }),
      );

      // 落在名单那道闸上：`team-invalid` 说的是"这份团队配置写错了"，
      // 而不是"某个专家自己没解析出来"——两者的修法不同。
      expect(error).toBeInstanceOf(TeamError);
      expect((error as TeamError).code).toBe('team-invalid');
      expect((error as TeamError).message).toContain(missing); // 写错的是哪个名字
      expect((error as TeamError).message).toContain('tech-lead'); // 已登记的有谁
      expect((error as TeamError).message).toContain('frontend-expert');
    });
  }
});

describe('名字在名单里，不代表那份配置能用', () => {
  it('专家名登记着、但配置内容坏掉时，召集仍然失败', async () => {
    // 这条专门证明「只查名单」是不够的：`assertTeamExpertsExist` 会放这份配置过去，
    // 只有真解析才拦得住。少了第 2 步，坏配置要等到那个成员跑第一步时才炸。
    const experts = expertSource({
      'broken-expert': brokenExpertText('broken-expert'),
      'tech-lead': expertText('tech-lead'),
    });

    const error = await rejected(
      loadTeam('review-team', {
        experts: experts.source,
        knownToolNames: KNOWN_TOOLS,
        teams: teamSource({
          'review-team': teamText({
            leader: 'tech-lead',
            members: [['前端', 'broken-expert']],
            name: 'review-team',
          }),
        }),
      }),
    );

    expect(error).toBeInstanceOf(ExpertError);
    expect((error as ExpertError).code).toBe('expert-invalid');
    expect((error as ExpertError).message).toContain('broken-expert');
  });

  it('团长那份配置坏掉时同样拦得住', async () => {
    const experts = expertSource({
      'broken-lead': brokenExpertText('broken-lead'),
      'frontend-expert': expertText('frontend-expert'),
    });

    const error = await rejected(
      loadTeam('review-team', {
        experts: experts.source,
        knownToolNames: KNOWN_TOOLS,
        teams: teamSource({
          'review-team': teamText({
            leader: 'broken-lead',
            members: [['前端', 'frontend-expert']],
            name: 'review-team',
          }),
        }),
      }),
    );

    expect(error).toBeInstanceOf(ExpertError);
    expect((error as ExpertError).code).toBe('expert-invalid');
    expect((error as ExpertError).message).toContain('broken-lead');
  });
});

describe('两道闸的顺序', () => {
  it('同时犯两个错时，报的是"专家不存在"那条——名单那道闸先跑', async () => {
    const experts = expertSource({
      'broken-expert': brokenExpertText('broken-expert'),
      'tech-lead': expertText('tech-lead'),
    });

    const error = await rejected(
      loadTeam('review-team', {
        experts: experts.source,
        knownToolNames: KNOWN_TOOLS,
        teams: teamSource({
          'review-team': teamText({
            leader: 'tech-lead',
            members: [
              ['前端', 'ghost-member'], // 不存在
              ['后端', 'broken-expert'], // 存在，但配置坏掉
            ],
            name: 'review-team',
          }),
        }),
      }),
    );

    expect(error).toBeInstanceOf(TeamError);
    expect((error as TeamError).code).toBe('team-invalid');
    expect((error as TeamError).message).toContain('ghost-member');
    // 顺序的硬判据：名单那道闸拦下时，一份专家配置都还没被读过。
    expect(experts.loads.size).toBe(0);
  });
});

describe('不存在的团队', () => {
  it('走 TeamCompositionError 与结构化码，而不是一个裸 Error，且列得出已登记的团队', async () => {
    const experts = expertSource({ 'tech-lead': expertText('tech-lead') });

    const error = await rejected(
      loadTeam('reviw-team', {
        experts: experts.source,
        knownToolNames: KNOWN_TOOLS,
        teams: teamSource({
          'release-team': teamText({
            leader: 'tech-lead',
            members: [['前端', 'tech-lead']],
            name: 'release-team',
          }),
          'review-team': teamText({
            leader: 'tech-lead',
            members: [['前端', 'tech-lead']],
            name: 'review-team',
          }),
        }),
      }),
    );

    expect(error).toBeInstanceOf(TeamCompositionError);
    expect((error as TeamCompositionError).code).toBe(TEAM_NOT_FOUND_CODE);
    expect((error as TeamCompositionError).message).toContain('reviw-team'); // 你要的是谁
    expect((error as TeamCompositionError).message).toContain('release-team'); // 已登记的有谁
    expect((error as TeamCompositionError).message).toContain('review-team');
  });

  it('一个团队都没有登记时，正文仍是一句说得通的话，而不是断在冒号上', async () => {
    const experts = expertSource({});

    const error = await rejected(
      loadTeam('review-team', {
        experts: experts.source,
        knownToolNames: KNOWN_TOOLS,
        teams: teamSource({}),
      }),
    );

    expect(error).toBeInstanceOf(TeamCompositionError);
    expect((error as TeamCompositionError).code).toBe(TEAM_NOT_FOUND_CODE);
    expect((error as TeamCompositionError).message).toContain('review-team');
    // 空列表拼进去会让正文断成半句（"…已登记的有："）。断的是结构不是文案：
    // 正文不得以冒号收尾。
    expect((error as TeamCompositionError).message).not.toMatch(/[:：]\s*$/);
  });
});

describe('重复的专家只解析一次', () => {
  it('团长与某个成员是同一个专家时，那份配置只被读一次', async () => {
    // 召集一次团队要读 N+1 个文件；同一份读两遍是白付的代价。
    const experts = expertSource({
      'backend-expert': expertText('backend-expert'),
      'tech-lead': expertText('tech-lead'),
    });

    await loadTeam('review-team', {
      experts: experts.source,
      knownToolNames: KNOWN_TOOLS,
      teams: teamSource({
        'review-team': teamText({
          leader: 'tech-lead',
          members: [
            ['组长', 'tech-lead'], // 与团长同一个专家
            ['架构', 'tech-lead'], // 再来一次
            ['后端', 'backend-expert'],
          ],
          name: 'review-team',
        }),
      }),
    });

    expect(experts.loads.get('tech-lead')).toBe(1);
    expect(experts.loads.get('backend-expert')).toBe(1);
  });
});
