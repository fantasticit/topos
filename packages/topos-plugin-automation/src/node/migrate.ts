/**
 * 自动化诊断导出目录的迁移入口：本包里唯一允许引用旧布局迁移模块的文件。
 *
 * 来源：布局根下的 `diagnostics/`；目标：用户层数据目录 `automation/diagnostics`。其余文件需要旧落点
 * 或搬家时，一律经这里取，不直接引用迁移模块（门禁 `plugin-no-platform-layout` 守着这一条）。
 */
import {
  legacyDiagnosticsDirOf,
  migrateLegacyDirectory,
  type LegacyMigrationOutcome,
} from './diagnostics-legacy-migration.js';

export { legacyDiagnosticsDirOf };

const LEGACY_MARKER = '.legacy-diagnostics-migrated.json';

/** 把旧诊断导出搬进新落点（幂等；失败下次再试）。 */
export function migrateLegacyDiagnostics(input: {
  readonly legacyDir: string;
  readonly targetDir: string;
}): LegacyMigrationOutcome {
  return migrateLegacyDirectory({ ...input, markerName: LEGACY_MARKER });
}
