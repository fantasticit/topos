import { dirname, resolve } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';

// 从公开 package.json 选择 import 条件；createRequire.resolve 本身只选择 require 条件。
export function publicImportEntry(manifestPath, subpath) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const entry = manifest.exports?.[subpath]?.import;
  if (typeof entry !== 'string') {
    throw Object.assign(new Error('公开包入口的解析条件不匹配'), {
      code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
    });
  }
  const target = resolve(dirname(manifestPath), entry);
  if (!existsSync(target)) {
    throw Object.assign(new Error('缺少已构建的公开入口'), { code: 'PROBE_BUILD_REQUIRED' });
  }
  return target;
}
