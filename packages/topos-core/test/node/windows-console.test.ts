/**
 * 长驻进程要不要独立进程组，**按平台**决定。
 *
 * 这是一条纯函数用例，因为它守的那件事在开发机上**永远看不到**：`detached` 在
 * Windows 上的伤害是「模型每跑一条命令弹一个控制台黑框，出错的那些还留着不关」，
 * 而 macOS 与 Linux 上根本没有控制台这回事。真起一个子进程证明不了它——
 * `process-group.test.ts` 那两条真进程用例在 win32 上是 `skipIf` 掉的。
 *
 * 所以判据只能钉在**决定本身**上：`detachedFor` 是那个决定的唯一出处，
 * `process-runner.ts` 里的 spawn 与收走两处都读它。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { detachedFor } from '@/node/process-runner';

const RUNNER_SOURCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../src/node/process-runner.ts',
);

describe('长驻进程的独立进程组', () => {
  it('Windows 上一律不给：它在这个平台换不来进程组，却会把整棵树的控制台抽走', () => {
    expect({
      要了: detachedFor('win32', true),
      没要: detachedFor('win32', undefined),
    }).toEqual({ 要了: false, 没要: false });
  });

  it('Unix 上照给，且只在调用方真的要了的时候给', () => {
    expect({
      darwin要了: detachedFor('darwin', true),
      linux要了: detachedFor('linux', true),
      没要: detachedFor('darwin', undefined),
      明说不要: detachedFor('linux', false),
    }).toEqual({ darwin要了: true, linux要了: true, 没要: false, 明说不要: false });
  });

  /**
   * **决定接上了没有**——Wire 阶段那条 grep 自检，改成机检。
   *
   * 上面两条只证明 `detachedFor` 自己算得对。它算得对而 spawn 那一行照旧写
   * `detached: request.detached === true`，是本仓明确踩过的形态（`orphanJobsOf`：
   * 有实现、有用例、有导出，全仓零调用者）。而这一处的特殊之处在于**接没接上
   * 在开发机上验不了**：macOS 与 Linux 上两种写法的行为**一模一样**，差别只在
   * Windows 的控制台上。
   *
   * 所以判据只能落在源码上：`request.detached` 在这个文件里只许出现一次，且必须是
   * 喂给 `detachedFor` 的那一次。收走那一处读的是它的返回值（`detached`），
   * 因此不该再出现第二次。
   */
  it('这个决定真的接进了 spawn——绕过它在 macOS 上不会有任何一条用例变红', () => {
    const source = readFileSync(RUNNER_SOURCE, 'utf8');

    expect({
      直接读原始字段的次数: [...source.matchAll(/request\.detached/gu)].length,
      喂给了决定函数: /detachedFor\(process\.platform, request\.detached\)/u.test(source),
    }).toEqual({ 直接读原始字段的次数: 1, 喂给了决定函数: true });
  });
});
