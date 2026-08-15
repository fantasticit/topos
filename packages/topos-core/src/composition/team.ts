/**
 * 专家团的装配（P7 `topos-workflow-team` §7.7）。
 *
 * 这一层只做一件解析层做不了的事：**把「引用的专家都在不在」这条校验接上**。
 * `parseTeamConfig` 是纯文本转换，手里没有专家清单；要在那儿校验就得给它注入一份
 * 注册表，于是「哪些专家存在」有了两处判定。校验因此留在这里——**实例化之前**。
 *
 * 为什么必须有人调它：一个引用了不存在专家的团队会**安静地少一个人**，
 * 而那个人负责的活会安静地没人干。这类失败没有任何现象，只有结果。
 */
import { resolveExpert, type ExpertSource } from '../expert/index.js';
import {
  assertTeamExpertsExist,
  parseTeamConfig,
  type TeamConfig,
  type TeamName,
  type TeamSource,
} from '../team/index.js';

export interface TeamLoadOptions {
  readonly teams: TeamSource;
  readonly experts: ExpertSource;
  /** 工具名清单，用于专家配置里的工具白名单校验；与子代理那条路同一份。 */
  readonly knownToolNames: readonly string[];
}

/** 团队不存在时的错误码。结构化，调用方据它分流，不必匹配文案。 */
export const TEAM_NOT_FOUND_CODE = 'topos.team.not-found';

export class TeamCompositionError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'TeamCompositionError';
    this.code = code;
  }
}

/**
 * 载入并校验一份团队配置。
 *
 * 两步都做**完整**校验，顺序有意如此：
 *
 *  1. `assertTeamExpertsExist` —— 名字在不在。它只需要一份名单，最便宜，先跑；
 *     一次拼错的成员名在这里就说得出"你写的是谁、已登记的有谁"。
 *  2. 逐个真解析每份专家配置 —— **名字在不代表那份配置能用**。只查名单的话，
 *     一份 frontmatter 坏掉的专家配置会一路活到"团队已召集"之后才炸，
 *     而那时错误现场是某个成员的第一步，与"团队配置写错了"隔着好几层。
 *
 * 第 2 步的代价是召集一次团队要读 N+1 个文件。付得起：召集是每会话一次的事，
 * 而它买到的是「配置错误一律在召集时暴露」这条性质。
 */
export async function loadTeam(name: TeamName, options: TeamLoadOptions): Promise<TeamConfig> {
  const text = await options.teams.load(name);
  if (text === null) {
    const known = await options.teams.list();
    throw new TeamCompositionError(
      TEAM_NOT_FOUND_CODE,
      `没有名为 ${name} 的团队；已登记的有：${[...known].sort().join(' / ') || '（一个都没有）'}`,
    );
  }
  const config = parseTeamConfig(text, name);
  assertTeamExpertsExist(config, await options.experts.list());
  for (const expert of new Set([config.leader, ...config.members.map((member) => member.expert)])) {
    await resolveExpert({
      name: expert,
      source: options.experts,
      knownToolNames: options.knownToolNames,
    });
  }
  return config;
}
