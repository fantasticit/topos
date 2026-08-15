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

export {
  DEFAULT_EXPERT_MODE,
  DEFAULT_EXPERT_TIER,
  instantiateExpertTools,
  resolveExpert,
  resolveExpertConfig,
  resolveExpertSandboxPolicy,
} from './resolve.js';
