/**
 * **随仓专家的落盘路径必须是运行时那三个目录。**
 *
 * 工作区里只有三个落点，名字定在 `@topos/core` 的 `protocol/paths.ts` 上：
 * `drafts/`（中间物）、`out/`（交付物，每轮结束被收录成产物）、`uploads/`（用户放进来的）。
 * 这一条是**运行时的规范**，写进了恒启用的 `29-workspace.md`。
 *
 * 而照抄进来的第三方专家自带各自的约定：实测报回来的形态是成果落在 `deliverables/a-share/`、
 * `deliverables/trading-agent/`、`projects/my-novel/` 这些自建目录里。**那不是"少了一个
 * 提示"，是正文里明写着 `mkdir -p deliverables/xxx`**——模型照做，于是交付物永远进不了
 * 资料库，用户在成果里一件都看不到，而没有任何一处会报错。
 *
 * ## 判据为什么落在 `mkdir -p` 与那两个词上
 *
 * "这份正文有没有让模型往规范外的地方写"没有通用判据（自然语言里的路径写法是开集）。
 * 这里钉两件**具体、已经犯过**的事：
 *
 *  1. `mkdir -p` 的目标只能是那三个落点之一——一份正文要建目录，那就是在指定落点；
 *  2. `deliverables/` 与 `projects/` 这两个词不许再出现在模型读得到的正文里。
 *
 * **扫的是模型真读的那几类文件**（`agents/`、`rules/`、`SKILL.md`），不扫 `references/`
 * 与 `scripts/`：那些是随技能搬进来的参考资料与脚本，里面的路径说的是别的事
 * （第三方文档里的示例、脚本自己的相对目录），拿同一把尺子量它们只会量出一堆假阳性。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_EXPERT_PACKAGES_DIR } from '@/index';

/** 工作区里仅有的三个落点。名字与 `@topos/core` 的 `protocol/paths.ts` 一致。 */
const WORKSPACE_DIRS = ['drafts', 'out', 'uploads'];

/** 实测撞见过的两个自建落点。它们是这条用例的由来，也是它的下限。 */
const FORBIDDEN_DIRS = ['deliverables/', 'projects/'];

/** 模型真读的那几类：角色正文、随包规则、技能说明。 */
function promptFiles(): readonly { readonly name: string; readonly text: string }[] {
  const found: { name: string; text: string }[] = [];
  const walk = (dir: string, keep: (file: string) => boolean): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // `references/` 与 `scripts/` 是搬进来的资料与代码，不是写给模型的指令。
        if (entry.name !== 'references' && entry.name !== 'scripts') {
          walk(full, keep);
        }
        continue;
      }
      if (keep(entry.name)) {
        found.push({
          name: path.relative(BUILTIN_EXPERT_PACKAGES_DIR, full),
          text: readFileSync(full, 'utf8'),
        });
      }
    }
  };
  for (const pkg of readdirSync(BUILTIN_EXPERT_PACKAGES_DIR)) {
    const root = path.join(BUILTIN_EXPERT_PACKAGES_DIR, pkg);
    if (!statSync(root).isDirectory()) {
      continue;
    }
    walk(root, (file) => file === 'SKILL.md' || file.endsWith('.md'));
  }
  return found;
}

describe('随仓专家的落盘路径', () => {
  it('要建的目录只能是工作区那三个落点之一', () => {
    const offenders: string[] = [];
    for (const file of promptFiles()) {
      for (const match of file.text.matchAll(/mkdir\s+-p\s+([^\s`|;&\n]+)/g)) {
        const target = (match[1] ?? '').replace(/^\.\//, '');
        const head = target.split('/')[0] ?? '';
        // 变量占位（`{output_dir}` 一类）说的是"调用方给的那个目录"，不是一个写死的落点。
        if (head.startsWith('{') || head.startsWith('$')) {
          continue;
        }
        if (!WORKSPACE_DIRS.includes(head)) {
          offenders.push(`${file.name}: ${target}`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  it('正文里不许再出现 deliverables/ 与 projects/ 这两个自建落点', () => {
    const offenders = promptFiles()
      .filter((file) => FORBIDDEN_DIRS.some((dir) => file.text.includes(dir)))
      .map((file) => file.name);

    expect(offenders).toEqual([]);
  });
});
