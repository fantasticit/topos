/**
 * **专家自带的能力是整棵搬进来的，不是只有正文。**
 *
 * 上一轮只抄了 agent 正文与 `SKILL.md` 两类文本，把 `scripts/`、
 * `references/`、`templates/`、`canvas-fonts/` 整棵子树留在了仓外（1834 个文件、
 * 44 MB），然后在每份 `description` 前面加一句「本仓只随带这份技能的正文……」。
 * 那不是「照抄」，那是**把专家的能力拆了再声明它做不到**——用户的原话是
 * 「专家需要的能力是自闭环的，它自带 skill 补了能力」。
 *
 * 这个文件守的正是那一刀不要再来一次，三条各守一个**不会报错**的形态：
 *
 *  1. **正文点名的相对路径要在盘上。** 缺了不会有任何一处报错：模型读到正文，
 *     照着去 `Skill(file: 'scripts/office/unpack.py')`，从工具的失败里才得知
 *     这件事——而它这时已经按那条路径规划完了整个任务。
 *  2. **每个字体与它**同族**的 OFL 许可证同处一目录。** 少了许可证不影响任何功能，
 *     只是把一个分发合规问题变成了看不见的。判据必须是**按字族配对**——问「这个目录里
 *     有没有任意一份许可证」是零区分力的，见 `auditFontLicences` 上的说明。
 *  3. **`.codebuddy-plugin/` 不许跟进来。** 那份 `plugin.json` 已经转成本仓的
 *     `expert.json`；两份并存就是同一个包有两份清单，而没有一处会说哪份算数。
 */
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_EXPERT_PACKAGES_DIR } from '@/index';

interface DeclaredSkill {
  readonly name: string;
  readonly dir: string;
}

/** 清单声明过的那些技能目录。**只认声明**，与 `createDeclaredSkillSource` 同一条。 */
function declaredSkills(): DeclaredSkill[] {
  const found: DeclaredSkill[] = [];
  for (const pkg of readdirSync(BUILTIN_EXPERT_PACKAGES_DIR)) {
    const root = path.join(BUILTIN_EXPERT_PACKAGES_DIR, pkg);
    if (!statSync(root).isDirectory()) {
      continue;
    }
    const manifest = JSON.parse(readFileSync(path.join(root, 'expert.json'), 'utf8')) as {
      extensions?: {
        readonly '@topos/plugin-skill'?: { readonly directories?: readonly string[] };
      };
    };
    for (const one of manifest.extensions?.['@topos/plugin-skill']?.directories ?? []) {
      const dir = path.resolve(root, one);
      found.push({ name: `${pkg}/${path.basename(dir)}`, dir });
    }
  }
  return found;
}

/** 正文里长得像「本技能目录内的相对路径」的那些。 */
const RELATIVE_PATH = /(?:^|[`'"( ])((?:scripts|references|templates|assets)\/[\w./-]+\.\w{1,5})/g;

/**
 * 另一种写法：`${CORE_DIR}/skills/<技能名>/references/…`。
 *
 * **这一条不是补齐，是必需的**：`ppt-implement` 整份正文用的都是这种带变量前缀的
 * 绝对写法，上面那条正则一条都匹配不到它——变异实测把它 660 个模板所在的
 * `references/` 整棵删掉，用例照绿。而 660 个模板正是那个专家产出 pptx 的全部本事。
 */
function rootedPathsOf(skillName: string): RegExp {
  return new RegExp(`skills/${skillName}/([\\w./-]+\\.\\w{1,5})`, 'g');
}

/**
 * **不是资产、是产物**的那几条，逐条写明理由。
 *
 * 写死一张例外表是刻意的：它会随资产一起被人看见。换成"匹配不到就跳过"的宽松规则，
 * 下一次整棵子树被删掉时这条用例照样绿。
 */
const OUTPUTS: ReadonlyMap<string, string> = new Map([
  // `.NET` 那一路要模型自己新建这个脚本（正文第 53 行：「or a new .cs in a Console project」）。
  ['scripts/dotnet/task.csx', '模型自己要建的文件'],
  // 这三条相对的是**生成出来的那个前端工程**（`${WORKSPACE_DIR}/frontend/public/`），不是技能目录。
  ['assets/images/page-5.png', '生成工程里的产物'],
  ['assets/images/page-7.png', '生成工程里的产物'],
  ['assets/images/bg.png', '生成工程里的产物'],
]);

/**
 * **同族许可证的判据：`基名.split('-')[0]` 得在同目录找得到 `^<族名>.*(OFL|LICENSE)`。**
 *
 * 上一版问的是「这个目录里有没有**任意一份**许可证」，那是零区分力的：实测把每个
 * `canvas-fonts/` 的 27 份 OFL.txt 删到只剩 1 份，用例照绿；而当时真实存在的 24 个
 * 缺口它一个都没报。判据换成按字族配对之后，删任意一份 OFL.txt 都当场红——那 24 个
 * 也正是被它揪出来、进而被删掉的（见下面那条用例上的说明）。
 */
function auditFontLicences(): { naked: string[]; checked: number } {
  const naked: string[] = [];
  let checked = 0;
  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true });
    const siblings = entries.filter((one) => !one.isDirectory()).map((one) => one.name);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name));
        continue;
      }
      if (!entry.name.endsWith('.ttf')) {
        continue;
      }
      checked += 1;
      const family = entry.name.split('-')[0] as string;
      const licence = new RegExp(`^${family}.*(OFL|LICENSE)`, 'i');
      if (!siblings.some((one) => licence.test(one))) {
        naked.push(path.relative(BUILTIN_EXPERT_PACKAGES_DIR, path.join(dir, entry.name)));
      }
    }
  };
  walk(BUILTIN_EXPERT_PACKAGES_DIR);
  return { naked: naked.sort(), checked };
}

describe('自带技能的子树', () => {
  function auditPaths(pattern: (skill: DeclaredSkill) => RegExp): {
    missing: string[];
    checked: number;
  } {
    const missing: string[] = [];
    let checked = 0;
    for (const skill of declaredSkills()) {
      const body = readFileSync(path.join(skill.dir, 'SKILL.md'), 'utf8');
      const named = new Set([...body.matchAll(pattern(skill))].map((one) => one[1] ?? ''));
      for (const relative of named) {
        if (OUTPUTS.has(relative)) {
          continue;
        }
        checked += 1;
        if (!existsSync(path.join(skill.dir, relative))) {
          missing.push(`${skill.name} → ${relative}`);
        }
      }
    }
    return { missing, checked };
  }

  it('正文点名的相对路径都在盘上——只搬正文的那一版会当场红一大片', () => {
    const audit = auditPaths(() => RELATIVE_PATH);

    expect(audit.missing).toEqual([]);
    // 检查的条数不能塌到零：正则一旦失配，上面那条断言在空表上恒真。
    expect(audit.checked).toBeGreaterThan(200);
  });

  it('带 `${CORE_DIR}/skills/<名>/` 前缀写的那些也在盘上', () => {
    const audit = auditPaths((skill) => rootedPathsOf(skill.name.split('/')[1] as string));

    expect(audit.missing).toEqual([]);
    expect(audit.checked).toBeGreaterThan(0);
  });

  /**
   * **判据是空表，而空表是它本来就该有的样子。**
   *
   * 这里一度挂着一份 24 行的具名放行清单：`IBMPlexSerif` 与 `InstrumentSerif` 两族
   * （各 4 + 2 个文件 × 4 个带 `frontend-dev` 的包），上游 `canvas-fonts/` 就没带它们
   * 的证，包一级 `license/` 里只有**同名不同族**的 `IBMPlexMono-OFL.LICENSE` 与
   * `InstrumentSans-OFL.LICENSE`——名字像，不是同一族。当时按「第三方资产一个字节都
   * 不许动」如实登记，用例断言的是那份清单本身。
   *
   * **用户已裁决：没有许可证的字体拿掉。** 那 24 个文件已删。删之前查证过它们没有
   * 任何运行时引用：全树非二进制文件里 `.ttf` 这个串出现 **0 次**，四份
   * `frontend-dev/SKILL.md` 只把 `canvas-fonts/` 当目录整体提到（第 63、530 行），
   * 没有一处点名任何一个字体文件。所以这不是一次静默降级——剩下的 27 个字族各自
   * 带着 OFL，照常可用。
   */
  it('每一个字体文件旁边都有它**同族**的 OFL 许可证——随附是分发的硬要求', () => {
    const audit = auditFontLicences();

    expect(audit.naked).toEqual([]);
    // 扫过的字体数不能塌到零：一旦 walk 或后缀判断失手，上面那条断言在空表上恒真。
    // 盘上实测 192 个（4 个 `canvas-fonts/` × 48），阈值取 150 留出上游增删的余量。
    expect(audit.checked).toBeGreaterThan(150);
  });

  /**
   * **别家的清单不许跟进来。** `.codebuddy-plugin/plugin.json` 已经转成了
   * `expert.json`；两份并存的现象是同一个包有两份互相漂移的清单，而解析器只读一份。
   */
  it('别家的清单目录一个都没跟进来，而我们自己那份每个包都有', () => {
    const packages = readdirSync(BUILTIN_EXPERT_PACKAGES_DIR, { withFileTypes: true }).filter(
      (one) => one.isDirectory(),
    );

    for (const pkg of packages) {
      const root = path.join(BUILTIN_EXPERT_PACKAGES_DIR, pkg.name);
      expect(existsSync(path.join(root, '.codebuddy-plugin'))).toBe(false);
      expect(existsSync(path.join(root, 'expert.json'))).toBe(true);
    }
    expect(packages).toHaveLength(30);
  });
});

describe('新增专家的参考文档链接', () => {
  it('相对链接指向实际随包分发的文件', () => {
    const imported = [
      'ai-content-creator-team',
      'engineering-assurance-team',
      'engineering-workflow-skills',
      'job-hunt',
      'marketing-campaign-team',
      'mermaid-diagram-expert',
      'opc-team',
      'stock-partner-team',
    ];
    const missing: string[] = [];
    let checked = 0;
    function walk(dir: string): void {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(file);
        } else if (entry.name.endsWith('.md')) {
          for (const match of readFileSync(file, 'utf8').matchAll(
            /\]\((\.{1,2}\/[^)#]+)(?:#[^)]*)?\)/g,
          )) {
            checked += 1;
            if (!existsSync(path.resolve(dir, match[1] as string))) {
              missing.push(`${file}: ${match[1]}`);
            }
          }
        }
      }
    }
    for (const id of imported) {
      walk(path.join(BUILTIN_EXPERT_PACKAGES_DIR, id));
    }
    expect(checked).toBeGreaterThan(10);
    expect(missing).toEqual([]);
  });
});
