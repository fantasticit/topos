import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { expect, it } from 'vitest';

// 硬切 C8-7：本条从 Host 包迁来——平台用例不再点 External 的名，门禁由验收包代守。
const packageRoot = path.resolve(import.meta.dirname, '../../../topos-host');
const srcRoot = path.join(packageRoot, 'src');

function filesUnder(root: string): string[] {
  return readdirSync(root).flatMap((entry) => {
    const file = path.join(root, entry);
    return statSync(file).isDirectory() ? filesUnder(file) : [file];
  });
}

it('Host 不再替 External 插件取得或租用工作项存储', () => {
  const offenders = filesUnder(srcRoot)
    .filter((file) => file.endsWith('.ts'))
    .filter((file) =>
      /readyExternalWorkRuntime|bindExternalWorkStore|\.useWorkStore\(/u.test(
        readFileSync(file, 'utf8'),
      ),
    )
    .map((file) => path.relative(packageRoot, file));

  expect(offenders).toEqual([]);
});
