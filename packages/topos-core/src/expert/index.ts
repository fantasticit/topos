/**
 * 专家（P6 `topos-subagent` §1）：**一组能力的命名组合**。
 *
 * 两个模块各守一件事：`parse.ts` 把文本变成**声明**（只报错、不兜底、不填缺省），
 * `resolve.ts` 把声明变成**事实**（工具白名单筛过、模式落成真的沙箱策略）。
 * 分开是因为两者的失败形态完全不同——前者是"这份配置写错了"，
 * 后者是"这份配置在当前装配下要不到它想要的东西"。
 */
export {
  EXPERT_ERROR_CODES,
  ExpertError,
  MODEL_TIERS,
  type ExpertConfig,
  type ExpertErrorCode,
  type ExpertName,
  type ExpertSource,
  type ModelTier,
  type ResolvedExpert,
} from './types.js';

export { parseExpertConfig } from './parse.js';

/*
 * agent 定义（`agents/<name>.md`）。**必须转出去**：解析的调用方是宿主（它去盘上
 * 找那份文件），落点是 `AgentConfig.expert.definition`，两头都在包外。
 */
export {
  AGENT_FRONTMATTER_KEYS,
  parseAgentDefinition,
  personaOverrideOf,
  type AgentDefinition,
} from './agent-file.js';

/*
 * 专家包（`topos-expert-market` D3.5 ②，第 4 步）。**必须转出去**：判据（三处点名）
 * 的消费者是两个组合根——它们去盘上找包、把成员接进专家链、把主 agent 的正文交给
 * `AgentConfig.expert.definition`。两头都在包外。
 */
export {
  AGENT_FILE_EXTENSION,
  DEFAULT_AGENTS_DIRNAME,
  EXPERT_PACKAGE_FILE,
  EXPERT_PACKAGE_KEYS,
  EXPERT_PACKAGE_KINDS,
  agentFileOf,
  parseExpertPackage,
  rosterOf,
  skillNameOf,
  type ExpertPackageKind,
  type ExpertPackageManifest,
} from './package.js';

/*
 * 清单的展示面。**必须转出去**：`@topos/plugin-team` 拿它把一个专家团包翻成
 * `TeamConfig`（团名、给用户看的那句话、每一位的人名与职业），而 `TEAM.md` 退役之后
 * 这是那些字段唯一的落点。为什么这一半现在产出，见 `package-display.ts` 的文件头。
 */
export type { ExpertPackageDisplay, ExpertPackagePerson } from './package-display.js';

export {
  expertPackageDefinitions,
  expertPackageSource,
  loadExpertRoster,
  type ExpertPackageDefaults,
  type ExpertPackageRoster,
} from './roster.js';

/*
 * 展示面（`topos-expert-market` D1）。**与 `serialize.ts` 相反，它必须转出去**：
 * 消费者是宿主与界面（目录页、详情、召唤芯片），而回退链只此一份——散在使用点，
 * 「这位专家在卡片上叫什么」就会有三个答案。
 */
export { expertDisplayOf, type ExpertDisplay } from './display.js';
export { localizedListOf, localizedTextOf } from './localized.js';

/*
 * **`serialize.ts` 刻意不在这里转出**，与 `team/index.ts` 不转出 `serializeTeamConfig`
 * 是同一条：写配置这件事只有 `expert_create` / `team_create` 一个消费者，而它在包内。
 * 转出去等于多一条"绕过工具直接写配置"的公开路径，而那条路上没有任何一道闸
 * （不覆盖已有专家、白名单只能收窄，都在工具那一侧）。
 */

export {
  DEFAULT_EXPERT_MODE,
  DEFAULT_EXPERT_TIER,
  instantiateExpertTools,
  resolveExpert,
  resolveExpertConfig,
  resolveExpertSandboxPolicy,
} from './resolve.js';
