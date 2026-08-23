/**
 * lint 范围里的共享判据。
 *
 * 单独一个模块，是因为它有两个调用者——提交前的 `lint-staged.config.mjs` 与编辑后
 * 的 `verify-files.mjs`。两边各写一份正则的话，同一个文件会出现「提交时放过、
 * 编辑后拦下」这种自相矛盾的结果，而这种分叉不会有人主动发现。
 */

/**
 * 是不是**照抄进来的第三方正文**，也就是格式化工具一个字节都不许碰的那些。
 *
 * 两类，同一条理由：
 *
 *  1. `packages/<pkg>/assets/skills/**`——内置技能随正文附带的资产。没有任何一处
 *     import 它，模型按 `SKILL.md` 的指示把里面的脚本当命令跑；其中一部分是带自己
 *     LICENSE 的第三方件。
 *  2. `packages/topos-experts/assets/**`——随仓预制的专家包，整棵树都是从别家的
 *     专家市场**逐字照抄**来的 agent 正文与技能正文（出处见
 *     `openspec/changes/topos-expert-market/proposal.md`）。
 *
 * 两类都是**资产不是源码**：拿本仓的风格规则去审别人的文字，报出来的都是不该由我们
 * 处理的问题；更糟的是 `eslint --fix` / `prettier --write` 会改写模型真正读到的那份
 * 字节——正文被格式化工具悄悄换掉了，而这类改动在 diff 里看着人畜无害。
 *
 * **第二条刻意只圈 `topos-experts`，不圈所有包的 `assets/`**：core 的
 * `assets/experts/*.json` 与 plugin-team 的 `assets/teams/*.md` 是本仓自己写的，
 * 该守本仓的规矩。
 *
 * @param {string} file 仓库相对路径或绝对路径（lint-staged 给的是后者）
 * @returns {boolean}
 */
export function isSkillAsset(file) {
  return (
    /(?:^|\/)packages\/[^/]+\/assets\/skills\//.test(file) ||
    /(?:^|\/)packages\/topos-experts\/assets\//.test(file)
  );
}
