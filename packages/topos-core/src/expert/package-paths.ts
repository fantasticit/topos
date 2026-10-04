/**
 * 专家包清单里那些**相对包根的路径**怎么归一。
 *
 * 单拎一个模块是为了避开一条环：`package.ts` 拿它归一 `agents`，
 * `package-display.ts` 拿它归一 `avatar`，而前者已经 import 了后者。放在后者里
 * 反向引用得通、但读起来是「展示面顺带管路径」，那不是它的职责。
 */
import { isSafePathSegment } from '../scope/paths.js';

import { ExpertError } from './types.js';

/**
 * 一条相对包根的路径 → 规范化的相对路径。**越出包根一律抛**。
 *
 * `./agents/researcher.md` → `agents/researcher.md`；`./agents/` → `agents`；`../x` → 抛。
 * 逐段过 `isSafePathSegment`：那一份实现同时拦掉 `''` / `.` / `..` / 反斜杠 /
 * 首尾空白，而两套"哪些写法算越界"的判定必然漂移，漂松的方向是拿包外的文件冒充。
 */
export function normalizeRelativePath(value: string, what: string, source: string): string {
  const segments = value.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.length === 0 || segments.some((segment) => !isSafePathSegment(segment))) {
    throw new ExpertError(
      'expert-invalid',
      `专家包清单 ${source} 的 ${what} 不是包根下的相对路径：${JSON.stringify(value)}；` +
        '不得越出包根、不得含 .. 段',
    );
  }
  return segments.join('/');
}
