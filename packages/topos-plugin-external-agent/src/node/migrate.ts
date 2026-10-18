/**
 * 外部 Agent 旧分层数据的迁移入口：本包里唯一允许引用旧布局迁移模块的文件。
 *
 * 来源：旧的用户 / 工作区分层文档键与任务事件目录；目标：用户层数据目录（`userDataDocKey` 与
 * `dataDir`）。同一个用户在同一份存储上只跑一次，没搬成（部分失败）就丢掉记忆、下次再试。
 */
import {
  migrateLegacyExternalLayout,
  type LegacyLayoutInput,
  type LegacyLayoutOutcome,
} from './external-layout-legacy-migration.js';

export type { LegacyLayoutOutcome };

const settled = new WeakMap<object, Map<string, Promise<LegacyLayoutOutcome>>>();

/** 保证当前用户的旧数据已搬进新落点；同一份存储上并发或重复调用共享同一次结果。 */
export function settleExternalLayout(input: LegacyLayoutInput): Promise<LegacyLayoutOutcome> {
  let perUser = settled.get(input.docs);
  if (perUser === undefined) {
    perUser = new Map();
    settled.set(input.docs, perUser);
  }
  const known = perUser.get(input.userId);
  if (known !== undefined) {
    return known;
  }
  const running = migrateLegacyExternalLayout(input).then((outcome) => {
    if (outcome.state === 'partial') {
      perUser.delete(input.userId);
    }
    return outcome;
  });
  perUser.set(input.userId, running);
  return running;
}
