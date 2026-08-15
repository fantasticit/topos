/**
 * 专家团（P7 `topos-workflow-team`）：**配置，不是临时组队**。
 *
 * 四个模块各守一件事：`parse.ts` 读配置、`authority.ts` 判编排权（**纯函数**）、
 * `blackboard.ts` 是成员之间唯一的交换通道、`write-lock.ts` 让并发写不靠纪律。
 *
 * **判定与执行分开**是这一组的共同形状：`authorize` 只回答"这次操作允不允许"，
 * 真正的拒绝发生在工具层；这样"编排权"只有一处判定，绕不过去也漂移不了。
 */
export {
  TEAM_ERROR_CODES,
  TEAM_ROLES,
  TeamError,
  type BlackboardEntry,
  type MemberName,
  type TeamActor,
  type TeamConfig,
  type TeamErrorCode,
  type TeamMember,
  type TeamName,
  type TeamRole,
  type TeamSource,
} from './types.js';

export { assertTeamExpertsExist, parseTeamConfig } from './parse.js';

export { authorize, type TeamAuthorityContext, type TeamAuthorization } from './authority.js';

export {
  BLACKBOARD_RECORD_TYPE,
  DEFAULT_BLACKBOARD_STREAM_ID,
  openBlackboard,
  type Blackboard,
  type BlackboardOptions,
  type BlackboardPost,
  type BlackboardQuery,
  type BlackboardRecord,
  type PostedEntry,
} from './blackboard.js';

export {
  DEFAULT_WAIT_MS,
  DEFAULT_WRITE_LOCK_STREAM_ID,
  WRITE_LOCK_RECORD_TYPE,
  openWriteLocks,
  type OpenWriteLock,
  type WriteLockHandle,
  type WriteLocks,
} from './write-lock.js';
