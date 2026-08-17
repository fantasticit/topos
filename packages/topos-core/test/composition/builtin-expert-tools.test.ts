/**
 * **内置专家声明的工具名，必须在每一种方言的默认工具表里都存在。**
 *
 * `resolveExpertConfig` 对未注册的工具名是**抛错**，不是静默丢掉（那条裁决是对的：
 * 一个被改名的工具会让专家悄悄少一半能力，而配置看起来完好无损）。于是「工具改名」
 * 与「资产里写死了旧名字」这两件事一相遇，后果就是**那个专家彻底起不来**。
 *
 * 这正是实测撞到的：Windows 上命令工具叫 `PowerShell`（`topos-windows-runnable`
 * D-W1），而 `researcher` / `fact-checker` 的 `tools` 里写着 `Bash`，于是
 * `subagent_start researcher` 报「声明了未注册的工具：Bash」。团队 `research-brief`
 * 用的正是这两个专家，流程模板里的 `[专家:researcher]` 同理——一个名字没对上，
 * 三条路一起断。
 *
 * 判据必须**逐方言**过一遍：只按开发机那一种方言校验，等于让这条机检在出问题的
 * 那个平台上永远沉默。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { parseExpertConfig } from '@/expert/parse';
import { resolveExpertConfig } from '@/expert/resolve';
import { defaultToolNamesFor } from '@/tools/registry';
import type { ShellDialect } from '@/tools/types';

const EXPERTS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../assets/experts',
);

const DIALECTS: readonly ShellDialect[] = ['bash', 'powershell'];

function builtinExperts(): ReadonlyArray<readonly [string, string]> {
  return readdirSync(EXPERTS_DIR)
    .filter((file) => file.endsWith('.json'))
    .map((file) => [file, readFileSync(path.join(EXPERTS_DIR, file), 'utf8')] as const);
}

describe('内置专家与默认工具表', () => {
  it('资产目录里确实有专家——空目录会让下面每条断言都空转', () => {
    expect(builtinExperts().length).toBeGreaterThan(0);
  });

  it.each(DIALECTS)('%s 方言下，每个内置专家都解析得出来', (dialect) => {
    const known = defaultToolNamesFor(dialect);

    for (const [file, text] of builtinExperts()) {
      const config = parseExpertConfig(text, path.basename(file, '.json'));

      expect(
        () => resolveExpertConfig(config, [...known]),
        `${file} 在 ${dialect} 下起不来`,
      ).not.toThrow();
    }
  });

  /**
   * 上一条只说「解析得出来」，它对一个**根本不声明命令工具**的专家也成立。
   * 这一条钉的是另一半：声明了命令工具的那些，在两种方言下都要真的拿得到一个。
   */
  it('声明了命令工具的专家，在两种方言下都拿得到对应的那一个', () => {
    for (const [file, text] of builtinExperts()) {
      const config = parseExpertConfig(text, path.basename(file, '.json'));
      const wantsCommand = config.tools.some((name) => name === 'Bash' || name === 'PowerShell');
      if (!wantsCommand) {
        continue;
      }

      for (const dialect of DIALECTS) {
        const resolved = resolveExpertConfig(config, [...defaultToolNamesFor(dialect)]);
        const granted = resolved.toolNames.filter(
          (name) => name === 'Bash' || name === 'PowerShell',
        );

        expect(granted.length, `${file} 在 ${dialect} 下没有命令工具`).toBe(1);
      }
    }
  });
});
