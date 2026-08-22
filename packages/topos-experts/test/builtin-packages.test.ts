/**
 * **随仓预制的那批专家包，真的读得出来。**
 *
 * 这个包里 15 个目录全是**照抄进来的正文**（`third/` 的 workbuddy 专家市场），而它们
 * 要过的是本仓两个闭集解析器：`parseExpertPackage`（清单二十三键）与
 * `parseAgentDefinition`（frontmatter 六键、正文不许为空）。任何一份对不上，
 * `collectExpertPackages` 会把它放进 `rejected` 里——**那条路不抛异常**，
 * 现象是"这个专家人间蒸发，而用户以为他装上了"。所以本文件的第一条就是 rejected 为空。
 *
 * 其余三条各守一个不会报错的失败形态：
 *
 *  - **目录名即包 id**：id 是自带技能的命名空间前缀，也是撞名时"该删哪个包"的答案；
 *    它与清单里的 `name` 不一致的话，两处说法从此各走各的。
 *  - **正文表与名单是同一批人**：一边有一边没有的那一位，派出去时静静地用了宿主的人格。
 *  - **assets 进发布物**：不进 `files` 就等于装了包却一个专家都没有，而那不会报错。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

import { expertDefinitionsOf, type ExpertPackageDefaults } from '@topos/core';

import { describe, expect, it } from 'vitest';

import { BUILTIN_EXPERT_PACKAGES_DIR, builtinExpertPackages } from '@/index';

/** 用例里的部署缺省。真值由各宿主给（`expert-package-defaults.ts`）。 */
const DEFAULTS: ExpertPackageDefaults = {
  tools: ['Read', 'Glob', 'Grep', 'Bash'],
  optionalTools: ['Skill'],
};

describe('随仓预制的专家包', () => {
  it('十五个包全部读得出来，一个都没被拒', async () => {
    const found = await builtinExpertPackages(DEFAULTS);

    expect(found.rejected).toEqual([]);
    expect(found.packages).toHaveLength(15);
  });

  it('目录名就是包 id：自带技能的命名空间与撞名时的归属都认它', async () => {
    const found = await builtinExpertPackages(DEFAULTS);

    for (const one of found.packages) {
      expect(one.manifest.id).toBe(path.basename(one.root));
      expect(one.pluginId).toBe(one.manifest.id);
    }
  });

  it('派得出去的每一个名字都取得回它自己的正文，且那份正文不是空的', async () => {
    const found = await builtinExpertPackages(DEFAULTS);
    const definitions = expertDefinitionsOf(found.packages);

    const names = new Set<string>();
    for (const one of found.expertSources) {
      for (const name of await one.source.list()) {
        names.add(name);
      }
    }

    expect(names.size).toBe(27);
    for (const name of names) {
      expect(definitions.get(name)?.body.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('三个专家团的主理人不派出去，但它的正文仍在包里读得到', async () => {
    const found = await builtinExpertPackages(DEFAULTS);
    const teams = found.packages.filter((one) => one.manifest.kind === 'team');

    expect(teams.map((one) => one.manifest.id).sort()).toEqual([
      'gpt-researcher-team',
      'product-strategy-team',
      'software-company',
    ]);
    for (const team of teams) {
      expect(team.roster.persona.body.length).toBeGreaterThan(0);
      expect(expertDefinitionsOf([team]).has(team.manifest.lead)).toBe(false);
    }
  });

  it('assets 在发布物里：不进 files 就等于装了包却一个专家都没有', () => {
    const manifest = JSON.parse(
      readFileSync(path.resolve(import.meta.dirname, '../package.json'), 'utf8'),
    ) as { files: string[] };

    expect(manifest.files).toContain('assets');
  });

  /**
   * **别家的身份指令一个字都不许进来。**
   *
   * `third/` 的两份 agent 正文开头（与结尾）各有一整块「你不得自称 CodeBuddy /
   * Claude / GPT / MiniMax」。抄进来的结果是我们的模型被指示自称别人家的东西，
   * 而这一整块正是会替换掉 `persona` 那一节、直接进模型请求的字节。
   */
  it('照抄进来的正文里没有别家的身份指令', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const target = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(target);
        } else if (entry.name.endsWith('.md')) {
          const text = readFileSync(target, 'utf8');
          if (/MUST NOT[\s\S]{0,80}identify yourself|Final Identity Reminder/.test(text)) {
            offenders.push(target);
          }
        }
      }
    };
    walk(BUILTIN_EXPERT_PACKAGES_DIR);

    expect(offenders).toEqual([]);
  });

  /**
   * **别家的产品名不许挂在我们的产出上，也不许写进给模型的指令里。**
   *
   * 与上面那条（身份指令）是两件事：那条防的是「模型自称别人」，这条防的是
   * **别人的品牌被盖在用户拿到的东西上**。实测存在过两种，都已清掉：
   *
   *  1. `document-skills` 的三份副本把 `CodeBuddy` 写死成 Word 修订与批注的作者
   *     （`--author` 缺省值、`pack.py` 的元数据、`SKILL.md` 里让模型照抄的 XML 例子）。
   *     它不只在对话里说，它**写进用户交付的 `.docx`、跟着文件流出去**。
   *  2. `anti-distill` 的正文引用 `${CLAUDE_SKILL_DIR}`——那是别家的变量，
   *     **本仓的运行时从不设置它**（我们给的是 `SKILL_ROOT`，见 `plugin-skill/tool.ts`）。
   *     既是别家品牌，也是一处照抄带进来的真故障。
   *
   * ## 判据为什么这么窄
   *
   * 只禁这两个具体串，**不禁所有厂商名**——下面三类是刻意放行的，扩大判据会当场误伤：
   *
   *  - **Apache-2.0 / NOTICE 要求的署名**（`impeccable` 基于 Anthropic 的 frontend-design
   *    技能）——那是法定义务，删了是许可证违规；
   *  - **把厂商名当技术事实陈述**（`humanizer` 用「ChatGPT 会输出弯引号」当识别判据、
   *    选型表里的 `Claude Opus / GPT-4o-mini` 档位）——删了是把技能弄坏；
   *  - **真在调用的服务**（`minimax_*.py` 的 API 端点）——那是这份技能干的活本身。
   *
   * ## `expert.json` 从放行改成受管
   *
   * 这条例外存在过：`author.name` 里写着 `CodeBuddy` / `CodeBuddy Teams`，当时的理由是
   * 「那是被照抄那批资产的真实作者记录，删掉等于抹掉别人的署名」。**用户已裁决删除**，
   * 而署名并没有消失——它移进了 `openspec/changes/topos-expert-market/proposal.md`
   * 的「出处与授权」，那里说得比一个 `author` 栏更清楚（哪个包出自谁、原许可证是什么）。
   *
   * 把署名放在**数据**里的代价是：那一栏今天不进 `SummonListing`、界面上一处都看不见、
   * 运行时零消费（`EXPERT_PACKAGE_KEYS` 收下它只是为了不让整包被闭集解析器拒掉），
   * 于是它既尽不到署名的作用，又让别家的产品名留在会随发布物流出去的字节里。
   * 移到文档里两头都解决。
   *
   * 例外去掉之后，判据覆盖 `expert.json`（`.json` 本来就在后缀白名单里）。
   */
  it('别家的产品名没有挂在产出上，也没有写进给模型的指令里', () => {
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const target = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(target);
          continue;
        }
        if (!/\.(md|py|js|mjs|cjs|sh|json|cs|txt)$/.test(entry.name)) {
          continue;
        }
        const text = readFileSync(target, 'utf8');
        if (/CodeBuddy/.test(text) || /CLAUDE_[A-Z_]+/.test(text)) {
          offenders.push(target);
        }
      }
    };
    walk(BUILTIN_EXPERT_PACKAGES_DIR);

    expect(offenders).toEqual([]);
  });
});
