/**
 * lint 范围里的共享判据。
 *
 * 单独一个模块，是因为它有两个调用者——提交前的 `lint-staged.config.mjs` 与编辑后
 * 的 `verify-files.mjs`。两边各写一份正则的话，同一个文件会出现「提交时放过、
 * 编辑后拦下」这种自相矛盾的结果，而这种分叉不会有人主动发现。
 */

/**
 * 是不是内置技能随正文附带的资产（`packages/<pkg>/assets/skills/**`）。
 *
 * **它是资产不是源码**：没有任何一处 import 它，模型按 `SKILL.md` 的指示把里面的脚本
 * 当命令跑；其中一部分是带自己 LICENSE 的第三方件。拿本仓的风格规则去审别人的代码，
 * 报出来的都是不该由我们处理的问题；更糟的是 `eslint --fix` / `prettier --write`
 * 会改写正文所依赖的那份脚本——模型读到的东西被格式化工具悄悄换掉了。
 *
 * 只圈 `assets/skills/`，不圈整个 `assets/`：专家（`assets/experts/`）与团队
 * （`assets/teams/`）是本仓自己写的，该守本仓的规矩。
 *
 * @param {string} file 仓库相对路径或绝对路径（lint-staged 给的是后者）
 * @returns {boolean}
 */
export function isSkillAsset(file) {
  return /(?:^|\/)packages\/[^/]+\/assets\/skills\//.test(file);
}
