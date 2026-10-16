/**
 * 团队的**管理面**：`team_start`（召集一个已存在的团队）与 `team_create`（组建一个）。
 *
 * 与黑板两件套（`team-tools.ts`）刻意分开，因为两者的装配条件相反：黑板**跟着团队走**
 * （没团队就没黑板），而这两个的存在意义恰恰是**还没有团队的时候**。合在一处的话，
 * 模型永远召集不了第一个团队——它手上没有那个工具。
 *
 * ## 三条纪律
 *
 *  1. **召集从下一轮生效，且必须说出口。** 工具表与提示词节在运行开始时装配；中途
 *     热插等于让同一次运行的后半段看到前半段日志里没有的东西，「模型可见即已记录」
 *     当场断掉。不说这一句的后果很具体：模型召集完立刻去调 `blackboard_write`，
 *     撞「没有这个工具」，而它没有任何线索该等一轮。
 *  2. **组建 ≠ 召集。** `team_create` 建完不自动召集。分开才查得出"谁在什么时候
 *     改了阵容"与"谁在什么时候带上了它"是两件事。
 *  3. **一个字都不自己判合法性。** 专家在不在走 `assertTeamExpertsExist`，
 *     文本写不写得出走 `serializeTeamConfig`，两者都会抛 `TeamError`。在这里再判一遍
 *     就有了两处判定，而两处迟早漂移——漂移的那一刻，模型会发现"同一个操作换个入口
 *     就成了"。
 *
 * ## 为什么 `members` 是一个对象数组
 *
 * `work-tools.ts` 那条「嵌套对象在多数端点上会被模型填成各种形状」的告诫，说的是
 * **给一个字段套一层对象**（那里的 `blockReason` 被扁成了 `kind:标识`）。这里不同：
 * 成员本来就是一张表，每行三个字段，而"数组里放小对象"是工具模式里最常见的形状。
 * 真正该避免的是另一条路——为它另发明一套 `名字: 专家 [可写]` 的字符串文法，
 * 那样 `TEAM.md` 的成员行就有了**两个解析器**。
 */
import {
  CONFINED_SANDBOX_MODES,
  ExpertError,
  MODEL_TIERS,
  parseExpertConfig,
  resolveExpertConfig,
  type ConfinedSandboxMode,
  type ExpertConfig,
  type ExpertSource,
  type ModelTier,
  type Tool,
  type ToolInputSchema,
  type ToolResult,
} from '@topos/core';
import { fieldOf, serializeExpertConfig, stringField, toolFailure } from '@topos/core/extension';

import { assertTeamExpertsExist } from './parse.js';
import { TeamError, type TeamConfig, type TeamMember, type TeamSource } from './types.js';

export const TEAM_ADMIN_TOOL_NAMES = ['team_start', 'team_create', 'expert_create'] as const;
export type TeamAdminToolName = (typeof TEAM_ADMIN_TOOL_NAMES)[number];

export interface TeamAdminToolsOptions {
  /** 团队配置的来源。`save` 缺席即这个部署不支持新建，`team_create` 如实报。 */
  readonly source: TeamSource;
  /**
   * 专家配置的来源。**由装配点给**：本模块不认识工作区。
   *
   * 收整个来源而不是一份名单，是因为 `expert_create` 要的比 `team_create` 多两样：
   * `load` 用来挡住"覆盖一个已有的专家"，`save` 用来落盘（缺席即这个部署只读）。
   */
  readonly experts: ExpertSource;
  /**
   * 本次装配**真正注册了**的工具名。
   *
   * 是个闭包而不是一张表：团队管理面自己就在那张工具表里，装配的那一刻它还没装完。
   * 它守的是一条实打实的边界——新建的专家，工具白名单只能是这份名单的子集，
   * **模型造不出一个比它自己更有能力的专家**。
   */
  readonly knownToolNames: () => readonly string[];
  /**
   * 记下"这条会话召集了哪个团队"。**由装配点给**：会话选择存在哪是宿主的事，
   * core 不该知道（桌面端存具名小文档，命令行可以只存在内存里）。
   */
  readonly select: (name: string) => Promise<void>;
}

const START_SCHEMA: ToolInputSchema = {
  properties: {
    name: { description: '要召集的团队名。必须是工作区里已登记的那些之一。', type: 'string' },
  },
  required: ['name'],
  type: 'object',
};

const CREATE_SCHEMA: ToolInputSchema = {
  properties: {
    charter: {
      description:
        '团章正文（目标与验收标准）。不要带「## 团章」标题；分小节用三级标题，二级标题会被拒。',
      type: 'string',
    },
    description: { description: '一句话说清这个团队是干什么的。', type: 'string' },
    leader: {
      description:
        '团长的专家名（不是成员名）。团长不在 members 里，是另外一位专家；' +
        '没有合适的就先用 expert_create 建一个。',
      type: 'string',
    },
    members: {
      description: '成员表。每人一个专家；writable 为真才能写文件（缺省不能）。',
      items: {
        properties: {
          expert: { type: 'string' },
          name: { type: 'string' },
          writable: { type: 'boolean' },
        },
        required: ['name', 'expert'],
        type: 'object',
      },
      type: 'array',
    },
    name: { description: '团队名，也是它在工作区里的目录名。', type: 'string' },
    skills: {
      description: '团专属技能名。缺省即只用工作区级的那些。',
      items: { type: 'string' },
      type: 'array',
    },
    workflows: { description: '团专属流程名。', items: { type: 'string' }, type: 'array' },
  },
  required: ['name', 'description', 'charter', 'leader', 'members'],
  type: 'object',
};

const EXPERT_SCHEMA: ToolInputSchema = {
  properties: {
    description: {
      description:
        '一句话说清这个专家做什么、以及它不做什么（例：「核对权限边界，只读不改」）。' +
        '组队时按它选人。',
      type: 'string',
    },
    mode: {
      description: `文件效果模式，缺省 read-only。要改文件才给 workspace-write。可选：${CONFINED_SANDBOX_MODES.join(' / ')}。`,
      type: 'string',
    },
    name: {
      description: '专家名，也是它在工作区里的文件名。已经存在的名字不能重建。',
      type: 'string',
    },
    tier: {
      description: `模型档位，缺省 balanced。可选：${MODEL_TIERS.join(' / ')}。`,
      type: 'string',
    },
    tools: {
      description:
        '工具白名单：只能从你现在手上有的工具里挑，写别的会被拒；没列出来的工具这个专家拿不到。',
      items: { type: 'string' },
      type: 'array',
    },
  },
  required: ['name', 'description', 'tools'],
  type: 'object',
};

/**
 * 把一次 `TeamError` / `ExpertError` 翻成工具拒绝。
 *
 * 结构化的码写进正文——模型看得见的只有正文。别的异常**原样抛**：那是编程错误，
 * 包成一次"工具失败"只会让模型对着一个它改不动的东西反复重试。
 */
function failureOf(error: unknown): ToolResult {
  if (error instanceof TeamError || error instanceof ExpertError) {
    return toolFailure('invalid-input', `${error.code}：${error.message}`);
  }
  throw error;
}

function availableLine(names: readonly string[]): string {
  return names.length === 0
    ? '当前工作区尚未登记任何团队；用 team_create 先建一个。'
    : `已登记的是：${names.join(' / ')}。`;
}

function stringsOf(input: unknown, key: string): readonly string[] | undefined {
  const raw = fieldOf(input, key);
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const values = raw.filter((entry): entry is string => typeof entry === 'string');
  return values.length === 0 ? undefined : values;
}

/**
 * 成员表。**只做形状转换，一个字段都不校验**——名字合不合法、专家存不存在分别由
 * `serializeTeamConfig` 与 `assertTeamExpertsExist` 判。
 */
function membersOf(input: unknown): readonly TeamMember[] | undefined {
  const raw = fieldOf(input, 'members');
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined;
  }
  const members: TeamMember[] = [];
  for (const entry of raw) {
    const name = stringField(entry, 'name');
    const expert = stringField(entry, 'expert');
    if (name === undefined || expert === undefined) {
      return undefined;
    }
    members.push({
      name,
      expert,
      ...(fieldOf(entry, 'writable') === true ? { writable: true } : {}),
    });
  }
  return members;
}

function startTool(options: TeamAdminToolsOptions): Tool {
  return {
    description: '召集一个已经登记的团队，从下一轮生效。要新建一个团队用 team_create。',
    inputSchema: START_SCHEMA,
    name: 'team_start',
    async execute(input: unknown): Promise<ToolResult> {
      const name = stringField(input, 'name')?.trim();
      if (name === undefined || name === '') {
        return toolFailure('invalid-input', 'name 必须是非空字符串。');
      }
      /*
       * **读坏了与没有，报的不是同一句话。** 来源现在吐配置而不是文本，于是一份
       * 写坏的 `TEAM.md` 在这里抛而不是给 `null`——揉成"没有这个团队"的现象是
       * 「我明明写了它，它说没有」，而模型据那句话会去建一个同名的新团队。
       */
      let found;
      try {
        found = await options.source.load(name);
      } catch (error) {
        return failureOf(error);
      }
      if (found === null) {
        // 列出可选项：不列的话模型只能挨个猜名字，而每猜一次就是一步。
        return toolFailure(
          'invalid-input',
          `没有名为 ${name} 的团队。${availableLine(await options.source.list())}`,
        );
      }
      await options.select(name);
      return {
        ok: true,
        output:
          `已召集团队 ${name}，下一轮生效。本轮没有黑板，work_create 也还不能用 assignee=member ` +
          '指派成员；把本轮的事说完即可。',
      };
    },
  };
}

function createTool(options: TeamAdminToolsOptions): Tool {
  return {
    description:
      '组建一个团队：把阵容写成工作区里的一份配置。建完不等于召集，要带上它随后调 team_start。' +
      '已经有合适的团队就直接召集，不要重复建。',
    inputSchema: CREATE_SCHEMA,
    name: 'team_create',
    async execute(input: unknown): Promise<ToolResult> {
      const save = options.source.save;
      if (save === undefined) {
        // 假装建好了最糟：模型随后去召集，撞一个"没有这个团队"，而它刚刚才建过。
        return toolFailure('invalid-input', '团队来源只读，不支持新建；只能召集已经登记的团队。');
      }
      const name = stringField(input, 'name');
      const description = stringField(input, 'description');
      const charter = stringField(input, 'charter');
      const leader = stringField(input, 'leader');
      const members = membersOf(input);
      if (
        name === undefined ||
        description === undefined ||
        charter === undefined ||
        leader === undefined ||
        members === undefined
      ) {
        return toolFailure(
          'invalid-input',
          'name / description / charter / leader 都必须是非空字符串，members 至少一个且每人要有 name 与 expert。',
        );
      }
      /*
       * **同名的不许覆盖**，与 `expert_create` 同一条裁决：覆盖得了一个已登记的团队，就等于
       * 能悄悄换掉它的成员表与团章，而召集它的人看到的名字一个字都没变。改一个已有的团队
       * 是用户在工作区里改那份配置，是一次人看得见的修改。
       */
      /*
       * 大小写不敏感：大小写不敏感的文件系统上 `Brief` 与 `brief` 落到同一份配置，按字节比较
       * 的查重在那里等于没查。
       */
      const existing = (await options.source.list()).find(
        (one) => one.toLowerCase() === name.toLowerCase(),
      );
      if (existing !== undefined) {
        return toolFailure(
          'invalid-input',
          `已经有一个叫 ${existing} 的团队了。要用它就直接调 team_start；要一个不一样的就换个名字，` +
            '要改它的阵容请用户去改工作区里那份团队配置。',
        );
      }
      const skills = stringsOf(input, 'skills');
      const workflows = stringsOf(input, 'workflows');
      const config: TeamConfig = {
        name,
        description,
        charter,
        leader,
        members,
        ...(skills === undefined ? {} : { skills }),
        ...(workflows === undefined ? {} : { workflows }),
      };
      try {
        /*
         * 顺序有意如此：**先校验再落盘**。反过来的话，一个引用了不存在专家的团队会先
         * 躺到盘上，而模型拿到的是一句失败——盘上那份没人会去收。
         *
         * `serializeTeamConfig` 那一道（名字里不许有换行之类）现在在来源里边，
         * 它照样在落盘之前抛，因此这条顺序性质没变。
         */
        assertTeamExpertsExist(config, await options.experts.list());
        await save(name, config);
      } catch (error) {
        return failureOf(error);
      }
      return {
        ok: true,
        output: `已建团队 ${name}（团长 ${leader}，成员 ${members.length} 人）。要带上它，调 team_start。`,
      };
    },
  };
}

/**
 * 一份新专家的**声明**。字段一个都不在这里校验：形状归 `serializeExpertConfig`，
 * 词汇表归 `parseExpertConfig`，工具存不存在归 `resolveExpertConfig`。
 */
function expertConfigOf(input: unknown): ExpertConfig | undefined {
  const name = stringField(input, 'name');
  const description = stringField(input, 'description');
  const tools = stringsOf(input, 'tools');
  if (name === undefined || description === undefined || tools === undefined) {
    return undefined;
  }
  const tier = stringField(input, 'tier');
  const mode = stringField(input, 'mode');
  return {
    description,
    name,
    tools,
    // 未知的档位 / 模式**照样带下去**：由 `parseExpertConfig` 报
    // `expert-unknown-capability` 并列出可选项。在这里先滤一道就成了静默丢弃，
    // 而模型会拿到一个与它声明的不一样的专家。
    ...(tier === undefined ? {} : { tier: tier as ModelTier }),
    ...(mode === undefined ? {} : { mode: mode as ConfinedSandboxMode }),
  };
}

/**
 * 组建一个专家。**比 `team_create` 多两道闸**，因为专家配置定义的是能力面：
 *
 *  1. **只能收窄**：白名单只许是本次装配已注册工具的子集（`resolveExpertConfig` 判）。
 *  2. **不许改写已有的**：能覆盖 `researcher`，就等于能把一个只读专家悄悄改成可写的，
 *     而引用它的团队配置里那一行看起来一个字都没变——那才是真的推翻了「可审计」。
 *     要改一个已有的专家，改的是工作区里那份文件，那是一次人看得见的 diff。
 */
function createExpertTool(options: TeamAdminToolsOptions): Tool {
  return {
    description:
      '新建一个专家（工具白名单 + 文件效果模式 + 模型档位），落成工作区里的一份配置。' +
      '现成的专家不够用时才建。建完即登记进专家清单：可写进 team_create 的成员表或 leader。',
    inputSchema: EXPERT_SCHEMA,
    name: 'expert_create',
    async execute(input: unknown): Promise<ToolResult> {
      const save = options.experts.save;
      if (save === undefined) {
        return toolFailure('invalid-input', '专家来源只读，不支持新建；只能用已登记的专家组队。');
      }
      const config = expertConfigOf(input);
      if (config === undefined) {
        return toolFailure(
          'invalid-input',
          'name / description 必须是非空字符串，tools 至少给一个工具名。',
        );
      }
      if ((await options.experts.load(config.name)) !== null) {
        return toolFailure(
          'invalid-input',
          `已经有一个叫 ${config.name} 的专家了。要用它就直接写进成员表；要一个不一样的就换个名字，` +
            '要改它请用户去改工作区里那份专家配置。',
        );
      }
      let text: string;
      try {
        // 三步一步都不能省，且顺序有意如此：**先写得出、再读得回、最后要得到**。
        // 落盘在最后——反过来的话，一份声明了不存在工具的配置会先躺到盘上，
        // 而模型拿到的是一句失败，盘上那份没人会去收。
        text = serializeExpertConfig(config);
        resolveExpertConfig(parseExpertConfig(text, config.name), options.knownToolNames());
      } catch (error) {
        return failureOf(error);
      }
      await save(config.name, text);
      return {
        ok: true,
        output: `已建专家 ${config.name}，已登记进专家清单。要进团队，把它写进 team_create 的成员表或 leader。`,
      };
    },
  };
}

export function createTeamAdminTools(options: TeamAdminToolsOptions): readonly Tool[] {
  // 顺序即 `TEAM_ADMIN_TOOL_NAMES` 的顺序：装配点与用例都按位置取过它们。
  return [startTool(options), createTool(options), createExpertTool(options)];
}
