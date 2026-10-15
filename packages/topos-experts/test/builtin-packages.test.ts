/**
 * **随仓预制的那批专家包，真的读得出来。**
 *
 * 这个包里 23 个目录全是**照抄进来的正文**（`third/` 的 workbuddy 专家市场），而它们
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

import {
  expertDefinitionsOf,
  parseExpertConfig,
  resolveExpertConfig,
  type ExpertPackageDefaults,
} from '@topos/core';

import { describe, expect, it } from 'vitest';

import { BUILTIN_EXPERT_PACKAGES_DIR, builtinExpertPackages } from '@/index';

/** 用例里的部署缺省。真值由各宿主给（`expert-package-defaults.ts`）。 */
const DEFAULTS: ExpertPackageDefaults = {
  tools: ['Read', 'Glob', 'Grep', 'Bash'],
  optionalTools: ['Skill'],
};

/**
 * **别家的产品名不许挂在我们的产出上，也不许写进给模型的指令里。**
 *
 * 与「身份指令」那条是两件事：那条防的是「模型自称别人」，这条防的是
 * **别人的品牌被盖在用户拿到的东西上**，以及**照抄带进来的真故障**——
 * 别家运行时才设置的变量、别家才存在的目录，在这台机器上展开成空串或不存在的路径，
 * 而没有任何一处会因此报错。
 *
 * ## 这份判据换过一次，因为上一版是假绿的
 *
 * 上一版写的是 `/CodeBuddy/.test(text) || /CLAUDE_[A-Z_]+/.test(text)`——两条都**大小写
 * 敏感**，而盘上这种精确写法一个都不剩（实测 `grep -oI CodeBuddy` = 0，`CLAUDE_` = 0），
 * 同时 `grep -oIi codebuddy` = **60**。也就是说这条声称「别家产品名不许挂在产出上」的
 * 用例**永远不会红**，它绿了七条只是因为它什么都没在看。判据改成下面这张表之后，
 * 第一次跑当场红出 **29 个文件**（4 个包 + `ppt-implement` 整个技能子树）。
 *
 * ## 每一条在防什么
 *
 *  1. **`codebuddy` 不分大小写**——盘上全是 `CODEBUDDY_PLUGIN_ROOT` / `.codebuddy/` /
 *     `CODEBUDDY.md` 这种形态，一条大小写敏感的判据一个都拦不到。
 *  2. **别家运行时才设置的变量**（`${CLAUDE_SKILL_DIR}` 一类）——本仓给的是
 *     `SKILL_ROOT`（`plugin-skill/src/tool.ts` 在正文末尾报出 `SKILL_ROOT=<dir>`）。
 *     这类串展开成空串、路径退化到 `/`，是照抄带进来的真故障，不只是品牌问题。
 *  3. **别家的家目录**（`~/.claude/…`）——同上，指令里那条路径在这台机器上不存在。
 *  4. **别家的项目级配置文件名**（`.cursorrules`）——它会**留在用户自己的项目里**。
 *  5. **把别家产品写死成产出的作者**——`--author` 缺省值、`pack.py` 的 docx 元数据。
 *     它不只在对话里说，它**写进用户交付的 `.docx`、跟着文件流出去**。判据是
 *     「`author` 附近 80 字符内跟着一个厂商名」，不是裸的厂商名（见下）。
 *
 * ## 哪些**刻意放行**，为什么
 *
 * **不禁裸的厂商名**——下面四类扩大判据会当场误伤，逐条核过：
 *
 *  - **Apache-2.0 / NOTICE 要求的署名**（`impeccable` 基于 Anthropic 的 frontend-design
 *    技能，`license/impeccable-NOTICE.txt`）——那是法定义务，删了是许可证违规；
 *  - **把厂商名当技术事实陈述**（`humanizer` 用「ChatGPT 会输出弯引号」当识别判据；
 *    `agent-team-orchestration/references/team-setup.md:31` 的选型表
 *    `Top tier (e.g., Claude Opus, GPT-4.5)`）——删了是把技能弄坏；
 *  - **真在调用的服务**（`minimax_*.py` 打 `api.minimax.io`）——那是这份技能干的活本身；
 *  - **技能自己 frontmatter 里的 `metadata.author`**（三份 `minimax-docx/SKILL.md`
 *    写着 `author: MiniMaxAI`，紧挨着 `license: MIT`）——**那是这份技能的作者本人**。
 *    改成 `Topos` 就是替一份 MIT 技能冒领作者，比它要解决的问题更坏。
 *
 * **第四类正是第 5 条要求值必须带引号的原因**：`w:author="MiniMaxAI"`（用户 `.docx`
 * 里的修订作者，要改）带引号，`author: MiniMaxAI`（技能自己的署名，不改）不带。
 * 同一个厂商名，两种位置两个答案，而位置由引号区分得开。窗口写法同时放过第三类：
 * `minimax_image.py` 里的端点附近没有 `author`。
 *
 * ## `expert.json` 从放行改成受管
 *
 * 这条例外存在过：`author.name` 里写着 `CodeBuddy` / `CodeBuddy Teams`，当时的理由是
 * 「那是被照抄那批资产的真实作者记录，删掉等于抹掉别人的署名」。**用户已裁决删除**，
 * 而署名并没有消失——它移进了 `openspec/changes/topos-expert-market/proposal.md`
 * 的「出处与授权」，那里说得比一个 `author` 栏更清楚（哪个包出自谁、原许可证是什么）。
 * 例外去掉之后，判据覆盖 `expert.json`（`.json` 本来就在后缀白名单里）。
 */
const FOREIGN_MARKS: readonly { readonly why: string; readonly pattern: RegExp }[] = [
  {
    why: 'codebuddy 这个名字（含 ${CODEBUDDY_*}、.codebuddy/、CODEBUDDY.md）',
    pattern: /codebuddy/i,
  },
  {
    why: '别家运行时才设置的变量，本仓给的是 SKILL_ROOT',
    pattern: /\b(?:CLAUDE|CURSOR|COPILOT|GEMINI)_[A-Z_]{2,}/,
  },
  { why: '别家的家目录，这台机器上不存在', pattern: /~\/\.(?:claude|codebuddy|cursor|gemini)\b/i },
  { why: '别家的项目级配置文件名，会留在用户自己的项目里', pattern: /\.cursorrules\b/ },
  {
    why: '把别家产品写死成产出的作者，会跟着 .docx 流出去',
    pattern:
      /author[\s\S]{0,80}?["'(:=]\s*["'](?:CodeBuddy|Claude|ChatGPT|Copilot|Gemini|Cursor|MiniMaxAI?)\b/i,
  },
];

describe('随仓预制的专家包', () => {
  it('三十个包全部读得出来，一个都没被拒', async () => {
    const found = await builtinExpertPackages(DEFAULTS);

    expect(found.rejected).toEqual([]);
    expect(found.packages).toHaveLength(30);
  });

  it('移除的数据分析专家及其自带技能不再进入预制目录', async () => {
    const found = await builtinExpertPackages(DEFAULTS);

    expect(readdirSync(BUILTIN_EXPERT_PACKAGES_DIR)).not.toContain('data-analysis');
    expect(found.packages.some((one) => one.manifest.id === 'data-analysis')).toBe(false);
    expect(expertDefinitionsOf(found.packages).has('data-analysis-expert')).toBe(false);
    expect(found.expertSources.some((one) => one.pluginId === 'data-analysis')).toBe(false);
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

    expect(names.size).toBe(83);
    for (const name of names) {
      expect(definitions.get(name)?.body.length ?? 0).toBeGreaterThan(0);
    }
  });

  it('十个专家团的主理人不派出去，但它的正文仍在包里读得到', async () => {
    const found = await builtinExpertPackages(DEFAULTS);
    const teams = found.packages.filter((one) => one.manifest.kind === 'team');

    expect(teams.map((one) => one.manifest.id).sort()).toEqual([
      'a-share-analysis',
      'ai-content-creator-team',
      'engineering-assurance-team',
      'gpt-researcher-team',
      'marketing-campaign-team',
      'opc-team',
      'product-strategy-team',
      'software-company',
      'stock-partner-team',
      'trading-agent',
    ]);
    for (const team of teams) {
      expect(team.roster.persona.body.length).toBeGreaterThan(0);
      expect(expertDefinitionsOf([team]).has(team.manifest.lead)).toBe(false);
    }
  });

  it('A股研究团队声明的金融连接工具在宿主已注册时进入每位成员的运行工具表', async () => {
    const found = await builtinExpertPackages(DEFAULTS);
    const source = found.expertSources.find((one) => one.pluginId === 'a-share-analysis');

    expect(source).toBeDefined();
    for (const name of (await source?.source.list()) ?? []) {
      const text = await source?.source.load(name);
      const config = parseExpertConfig(text as string, name);
      const resolved = resolveExpertConfig(config, [
        'Read',
        'Glob',
        'Grep',
        'Bash',
        'Skill',
        'connect_cloud_service',
      ]);

      expect(resolved.toolNames).toContain('connect_cloud_service');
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
        for (const mark of FOREIGN_MARKS) {
          if (mark.pattern.test(text)) {
            offenders.push(`${path.relative(BUILTIN_EXPERT_PACKAGES_DIR, target)} —— ${mark.why}`);
          }
        }
      }
    };
    walk(BUILTIN_EXPERT_PACKAGES_DIR);

    expect(offenders.sort()).toEqual([]);
  });
});

describe('新增团队成员的可选工具', () => {
  it('金融查询进入成员工具表，未配置服务与交易工具不进入', async () => {
    const found = await builtinExpertPackages(DEFAULTS);
    const source = found.expertSources.find((one) => one.pluginId === 'stock-partner-team');
    const names = (await source?.source.list()) ?? [];
    expect(names).toHaveLength(6);
    for (const name of names) {
      const config = parseExpertConfig((await source?.source.load(name)) as string, name);
      const base = ['Read', 'Glob', 'Grep', 'Bash', 'Skill'];
      const optional = ['mcp__westock-mcp__data_quote', 'mcp__westock-mcp__tool_filter'];
      const installed = resolveExpertConfig(config, [
        ...base,
        ...optional,
        'mcp__westock-mcp__portfolio_add',
      ]);
      expect(installed.toolNames).toEqual(expect.arrayContaining(optional));
      expect(installed.toolNames).not.toContain('mcp__westock-mcp__portfolio_add');
      expect(resolveExpertConfig(config, base).toolNames).toEqual(base);
    }
  });
});

describe('服务需求声明接线', () => {
  it('所有 MCP 工具模式都有同包声明，声明不携带地址或凭据', async () => {
    const result = await builtinExpertPackages(DEFAULTS);
    for (const pkg of result.packages) {
      const extension = pkg.manifest.extensions['@topos/plugin-mcp'] as
        | { readonly services?: readonly { readonly toolPatterns?: readonly string[] }[] }
        | undefined;
      const declared = (extension?.services ?? []).flatMap((service) => service.toolPatterns ?? []);
      for (const definition of [pkg.roster.lead, ...pkg.roster.members]) {
        for (const tool of definition.tools ?? []) {
          if (tool.startsWith('mcp__')) {
            expect(declared).toContain(tool);
          }
        }
      }
    }
  });
});
