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
 *
 * ## 能力块外置之后多了一半
 *
 * `Skill` 随 `@topos/plugin-skill` 出包之后，"未注册"多了第二种原因：**这台部署
 * 没装那个插件**。core 分不出它与错字，因此判据落在声明上——内置专家把 `Skill`
 * 写进 `optionalTools`，于是这里的两组断言各守一半：**没装也起得来**（下面前两条）
 * 与**装了就真的拿得到**（第三条）。只守前一半的话，把那一行整个删掉照样全绿。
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
  /**
   * **可选那一栏的另一半：装了那个插件的部署里，它真的要拿得到。**
   *
   * 上面两条只说"没装也起得来"，对一份把 `optionalTools` 整个删掉的资产同样成立——
   * 那才是这次外置真正的风险：内置技能与内置专家是一一配对的
   * （research↔researcher、diagnosis↔debugger、reviewing↔reviewer……），
   * 少了这一行，命令行与桌面上派出去的每个专家都不再读得到任何技能，而**不响**。
   */
  it('装了技能插件的部署里，每个内置专家都真的拿得到 Skill', () => {
    const known = [...defaultToolNamesFor('bash'), 'Skill'];

    for (const [file, text] of builtinExperts()) {
      const config = parseExpertConfig(text, path.basename(file, '.json'));
      const resolved = resolveExpertConfig(config, known);

      expect({ file, has: resolved.toolNames.includes('Skill') }).toEqual({ file, has: true });
    }
  });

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
