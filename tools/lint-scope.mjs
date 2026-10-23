/**
 * lint 范围里的共享判据。
 *
 * 单独一个模块，是因为它有两个调用者——提交前的 `lint-staged.config.mjs` 与编辑后
 * 的 `verify-files.mjs`。两边各写一份正则的话，同一个文件会出现「提交时放过、
 * 编辑后拦下」这种自相矛盾的结果，而这种分叉不会有人主动发现。
 */

/**
 * `.agents/skills/` 下**照抄进来的**技能树，按目录名逐个列出。
 *
 * 用显式列表而不是「整个 `.agents/skills/` 一律放过」，是因为这个目录同时住着本仓
 * 自己写的正文；一条通配会把它们一起豁免，而那正是规则该管的东西。加一棵 vendored
 * 技能时在这里补一行。
 *
 * `.claude/skills/` 下的同名目录不在此列——那是 `tools/project-skills.mjs` 生成的
 * 薄入口，本仓产物，照常受规则约束。
 */
const VENDORED_PROJECT_SKILLS = ['impeccable', 'vercel-react-best-practices'];

const VENDORED_PROJECT_SKILL_PATH = new RegExp(
  `(?:^|/)\\.agents/skills/(?:${VENDORED_PROJECT_SKILLS.join('|')})/`,
);

/**
 * 是不是**照抄进来的第三方正文**，也就是格式化工具一个字节都不许碰的那些。
 *
 * 三类，同一条理由：
 *
 *  1. `packages/<pkg>/assets/skills/**`——内置技能随正文附带的资产。没有任何一处
 *     import 它，模型按 `SKILL.md` 的指示把里面的脚本当命令跑；其中一部分是带自己
 *     LICENSE 的第三方件。
 *  2. `packages/topos-experts/assets/**`——随仓预制的专家包，整棵树都是从别家的
 *     专家市场**逐字照抄**来的 agent 正文与技能正文（出处见
 *     `openspec/changes/topos-expert-market/proposal.md`）。
 *  3. `VENDORED_PROJECT_SKILLS` 列的那几棵项目级技能树——同样是照抄的上游正文，
 *     只不过住在 `.agents/skills/` 而不是某个包里。
 *
 * 三类都是**资产不是源码**：拿本仓的风格规则去审别人的文字，报出来的都是不该由我们
 * 处理的问题；更糟的是 `eslint --fix` / `prettier --write` 会改写模型真正读到的那份
 * 字节——正文被格式化工具悄悄换掉了，而这类改动在 diff 里看着人畜无害。
 *
 * **第二条刻意只圈 `topos-experts`，不圈所有包的 `assets/`**：core 的
 * `assets/experts/*.json` 与 plugin-team 的 `assets/teams/*.md` 是本仓自己写的，
 * 该守本仓的规矩。**第三条同理只圈明确列出的那几棵**，不圈整个 `.agents/skills/`：
 * `desktop-packaging` 那三份是本仓自己写的正文，规则该管到它们头上。
 *
 * @param {string} file 仓库相对路径或绝对路径（lint-staged 给的是后者）
 * @returns {boolean}
 */
export function isSkillAsset(file) {
  return (
    /(?:^|\/)packages\/[^/]+\/assets\/skills\//.test(file) ||
    /(?:^|\/)packages\/topos-experts\/assets\//.test(file) ||
    VENDORED_PROJECT_SKILL_PATH.test(file)
  );
}

/** Sumi update / vendor 独占的产物，由 Sumi 的适配漂移检查逐字节验证。 */
export function isSumiGeneratedAsset(file) {
  return (
    /(?:^|\/)\.agents\/(?:skills\/sumi-[^/]+\/|commands\/sumi\/)/.test(file) ||
    /(?:^|\/)\.claude\/(?:skills\/sumi-[^/]+\/|commands\/sumi\/)/.test(file) ||
    /(?:^|\/)\.cursor\/(?:rules\/sumi-[^/]+\.mdc|commands\/sumi-[^/]+\.md|hooks\.json)$/.test(
      file,
    ) ||
    /(?:^|\/)control\/(?:bin\/sumi\.cjs|vendor\/sumi-runtime\.json)$/.test(file)
  );
}

/**
 * 是不是 `tools/project-skills.mjs` 生成的 Claude 发现入口。
 *
 * 入口的 frontmatter 是从正文**逐字节**抄过去的，`skills:check` 也逐字节比对；格式化器
 * 若把上游的 `"1.0.0"` 改成 `'1.0.0'`，入口就永远「未同步」。它仍受 lint 约束（不属于
 * `isSkillAsset`），只是不许格式化器改写——唯一写者是生成器。
 *
 * @param {string} file 仓库相对路径或绝对路径
 * @returns {boolean}
 */
export function isGeneratedSkillEntry(file) {
  return /(?:^|\/)\.claude\/skills\/[^/]+\/SKILL\.md$/.test(file);
}
