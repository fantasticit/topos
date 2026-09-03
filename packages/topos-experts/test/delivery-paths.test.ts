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

/**
 * 实测撞见过的两个自建落点。它们是这条用例的由来，也是它的下限。
 *
 * **带前缀边界**：裸子串会把 `https://github.com/x/projects/y` 这类链接也算成落点，
 * 而那不是往哪写的指令。
 */
const FORBIDDEN_DIRS = [/(?<![\w/.:-])deliverables\//, /(?<![\w/.:-])projects\//];

/**
 * 模型读得到的那些：包目录下所有 `.md`（角色正文、随包规则、技能说明、README）。
 *
 * **不扫 `references/` 与 `scripts/`**：那些是随技能搬进来的参考资料与代码，里面的路径
 * 说的是别的事，拿同一把尺子量只会量出一堆假阳性。
 */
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
    walk(root, (file) => file.endsWith('.md'));
  }
  return found;
}

/**
 * **别家宿主的编排 API。**
 *
 * 五个团队包的主理人正文原样带着另一套宿主的动作：「建立团队（`TeamCreate`）」「调度成员时
 * 在 `Agent` 工具的 `name` / `subagent_type` 参数里传 Agent ID」。topos 里这两样都不存在
 * ——团队是用户召唤出来的，派活只有 `work_create` + `assignee: member` 一条路。照着那段做的
 * 结果是**一件活都派不出去**，而屏幕上只会看到主理人自己把所有事做完。
 */
const FOREIGN_ORCHESTRATION = [
  'TeamCreate',
  'subagent_type',
  'Agent 工具',
  // 成员那一侧的同一套东西：正文原本写着"被主理人通过 Agent Team 机制 spawn"、
  // "通过 SendMessage 回传"、"收到 shutdown_request 后结束"。第一版词表只盯着主理人
  // 那几个词，于是九份成员正文带着病照样报绿——闸门对着仍然带病的语料说"没问题"，
  // 比没有闸门更危险。
  'Agent Team 机制',
  'Agent Team protocol',
  '创建 Agent Team',
  '并行 Agent Team',
  'SendMessage',
  'shutdown_request',
  '关闭团队',
];

/** 别家宿主的产品名与工具名。出现在正文里，模型就会去找一个这里没有的东西。 */
const FOREIGN_HOST_WORDS = ['WorkBuddy', 'CodeBuddy', 'workbuddy', 'codebuddy'];

/** 某人机器上的绝对路径。它们跟着资产被抄了进来，而模型会照着去读写。 */
const ABSOLUTE_PATH = /(?:^|[\s`"'(])[~]?\/(?:home|Users)\/[A-Za-z0-9_.-]+\//;

describe('随仓专家与别家宿主的边界', () => {
  /**
   * **先证明扫描器还活着。**
   *
   * 下面每一条断的都是 `offenders` 为空。`promptFiles()` 一旦因任何原因返回空数组
   * （`keep` 谓词写坏、目录常量改指到 `dist`、上游把 `agents/` 改名），**五条会一起
   * 变绿**——那时它们守的是"没有文件"，不是"没有问题"。
   */
  it('扫得到东西：这批资产里的正文数量不该塌到个位数', () => {
    expect(promptFiles().length).toBeGreaterThan(50);
  });

  it('不许再出现别家宿主的编排 API', () => {
    const offenders = promptFiles()
      .filter((file) =>
        FOREIGN_ORCHESTRATION.some((word) =>
          // 说明"这里没有它"的那一句本身要放行：它点名的目的正是让模型别去调。
          // 词表里的词先转义再拼进正则——加一个带 `.` 或 `(` 的词就会静默变成另一个模式。
          new RegExp(
            `(?<!不存在 \`)${word.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}`,
          ).test(file.text),
        ),
      )
      .map((file) => file.name);

    expect(offenders).toEqual([]);
  });

  /**
   * **逐行判，不逐文件判。** 按整份文件豁免的话，一份含协议常量的文件里再混进一句
   * "用某某宿主的内置 Python"也会被一起放行——那正是这条第一次跑出来时的形态。
   */
  it('不许出现别家宿主的产品名', () => {
    const offenders: string[] = [];
    for (const file of promptFiles()) {
      file.text.split('\n').forEach((line, index) => {
        const hit = FOREIGN_HOST_WORDS.some((word) => line.includes(word));
        // 第三方接口的协议常量除外：`sub_channel` 的固定值是服务端要求的，改了就调不通。
        const isProtocolConstant = line.includes('sub_channel') || line.includes('固定值');
        if (hit && !isProtocolConstant) {
          offenders.push(`${file.name}:${String(index + 1)}`);
        }
      });
    }

    expect(offenders).toEqual([]);
  });

  it('不许写某人机器上的绝对路径', () => {
    const offenders = promptFiles()
      .filter((file) => ABSOLUTE_PATH.test(file.text))
      .map((file) => file.name);

    expect(offenders).toEqual([]);
  });
});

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
      .filter((file) => FORBIDDEN_DIRS.some((dir) => dir.test(file.text)))
      .map((file) => file.name);

    expect(offenders).toEqual([]);
  });
});
