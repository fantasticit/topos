/**
 * 用户级技能目录的迁移入口：本包里唯一允许引用旧布局迁移模块的文件。
 *
 * 来源：家目录根下的 `skills/`；目标：用户层数据目录 `skills`。其余文件需要旧落点或搬家时，
 * 一律经这里取，不直接引用迁移模块（门禁 `plugin-no-platform-layout` 守着这一条）。
 */
import {
  legacyUserSkillsDirOf,
  migrateLegacyDirectory,
  type LegacyMigrationOutcome,
} from './user-skills-legacy-migration.js';

export { legacyUserSkillsDirOf };

const LEGACY_MARKER = '.legacy-skills-migrated.json';

/** 把旧目录里的技能搬进新落点（幂等；失败下次再试）。 */
export function migrateLegacyUserSkills(input: {
  readonly legacyDir: string;
  readonly targetDir: string;
}): LegacyMigrationOutcome {
  return migrateLegacyDirectory({ ...input, markerName: LEGACY_MARKER });
}
