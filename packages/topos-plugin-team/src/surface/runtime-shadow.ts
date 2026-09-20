/**
 * **一份档案是不是「运行时的影子」**（`topos-agent-modal-builders` D1）。
 *
 * ## 它要挡的是什么
 *
 * 已经撤掉的「本机发现」那一档，会给它扫到的每一条命令行自动写一份 Agent 档案：
 * 标识与 agent 名都取 `local-<provider>`，正文是一句模板。用户的原话点破了它：
 * **「不是用 codex 直接成为 agent，而是可以基于 codex 创建一个 agent，外部 agent
 * 本质上是一个运行时」**——那一行描述的是一条通道，不是一位能被指派任务的角色。
 *
 * ## 判据为什么是这三条，而不是显示名或描述
 *
 * 那一行在屏幕上最扎眼的是它那句「通过本机 Codex 执行协作任务」，但**文案不是判据**：
 * 它是表现层（本仓 `topos/no-presentation-assertion` 连断言都不许），而且用户在编辑里
 * 改一个字，按文案匹配的判定就当场失效、那一行又回来了。
 *
 * 结构上说得出来的事实只有一条：**这份档案的身份整个是从一条通道的身份派生的，
 * 没有一格属于它自己。**拆成三问：
 *
 *  1. 运行方式是本机命令行——「本机发现」只走这一路，内置与远程没有这条来路；
 *  2. `expert` 与 `id` 逐字相同——派它出去时用的名字就是这份档案的文件名，
 *     两者分家即说明它回答过「我是谁」；
 *  3. `id` 落在那条通道自己的命名空间里（`local-<provider>…`）。
 *
 * ## 第 3 条为什么是前缀而不是相等
 *
 * **词表改过名，盘上的文件没改**：本机 Claude 那一家从前写作 `claude-code`（产品名），
 * 现在统一成 `claude`（厂商名，见 `local-agent-providers.ts`），而当年铸出来的文件仍叫
 * `local-claude-code.json`。写成 `id === ` + `local-${provider}` 的话，恰恰是用户手上
 * 最常见的那一份漏网——而漏网的表现就是那一行照旧摆在 Agent 那一档上，没有任何报错。
 *
 * 前缀里带着 provider，所以它仍然挡不住别的东西：一位叫「本地评审」（`local-reviewer`）
 * 的自建 Agent 跑在 codex 上时，前缀 `local-codex` 对不上，它照列。
 *
 * ## 它只决定「列不列」
 *
 * **存量文件不迁移、不删除**（D1，与 `topos-agent-runtime` D1 同一条纪律）：用户自己
 * 放在 `agents/` 下的东西由用户决定去留。这个判据唯一的消费点是 Agent 那一档的清单。
 */
export function isRuntimeShadow(profile: {
  readonly id: string;
  readonly expert: string;
  readonly runtime: { readonly kind: string; readonly provider?: string | undefined };
}): boolean {
  const { runtime } = profile;
  if (runtime.kind !== 'local-cli' || runtime.provider === undefined) {
    return false;
  }
  return profile.expert === profile.id && profile.id.startsWith(`local-${runtime.provider}`);
}
