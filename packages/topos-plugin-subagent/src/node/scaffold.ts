const REVIEWER = {
  name: 'reviewer',
  description: '只读地看一遍并给出结论；不改任何文件。',
  tools: ['Read', 'Glob', 'Grep'],
  /*
   * **`Skill` 在可选栏里**，与 core 自带的八个专家同一条理由：它随
   * `@topos/plugin-skill` 出了包，"没注册"因此有两种原因——这台部署没装那个插件，
   * 或者这一行是个错字。写在硬要求栏里的话，一台没装技能的机器上这份样例专家
   * **整体起不来**，而那正是脚手架最不该给用户的第一印象。
   */
  optionalTools: ['Skill'],
  mode: 'read-only',
};
const BUILDER = {
  name: 'builder',
  description: '按给定的说明改文件、跑命令，做完给出结论。',
  /*
   * command-tool-name: 非数据用法
   *
   * 命令工具只写**一个规范拼法**。它在 Windows 上叫 `PowerShell`（D-W1），但
   * `resolveExpertConfig` 会把两种拼法对到本次注册的那一个——专家配置是可移植数据，
   * 一份文件要能跨平台用。两个都写反而会在映射之后变成同一个名字两遍。
   */
  tools: ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash'],
  // 同上：装了才有的东西写在可选栏，没装也起得来。
  optionalTools: ['Skill'],
  mode: 'workspace-write',
};

/** 样例只读声明；写入由显式初始化动作执行。 */
export function subagentWorkspaceScaffold() {
  return [REVIEWER, BUILDER].map((expert) => ({
    path: `experts/${expert.name}.json`,
    contents: `${JSON.stringify(expert, null, 2)}\n`,
  }));
}
