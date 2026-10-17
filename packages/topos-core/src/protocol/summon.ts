/**
 * **「这一段带着谁」**——召唤引用的唯一声明（硬切 C6-3 起为**开放引用**，design §23 / G4）。
 *
 * ## 为什么住在 core，而且住在 `protocol/`
 *
 * 宿主、界面与插件（无人值守任务）三处共用一份形状；界面引得动的只有子入口，`protocol/`
 * 零运行时依赖，三处共用一份且一道白名单都不用改。
 *
 * ## 开放引用：平台只认识一种来源
 *
 * 引用是 `{ provider, id }`。`provider` 是**谁能解释这个 id**：
 *
 *  - `expert-package`（{@link EXPERT_PACKAGE_SUMMON_PROVIDER}）——平台自己认识的唯一来源：
 *    这台机器上装着的专家包（任何清单类型都按包召唤，人格取包的主理人）；
 *  - 其余一律是**插件 id**：由那个插件的召唤目录贡献（`summonProviders`）列出与解释，平台
 *    不解析 id 的含义，也不认识它背后是什么。提供方没在运行，引用就召唤不了。
 *
 * 一段对话只带一个：「选一个自动清另一个」不是一条要靠人记得写的规则，**而是这个字段只有
 * 一个位置**。
 *
 * ## 这里不校验那个人存不存在
 *
 * 本模块只有形状，没有目录。「这个 id 指的人装没装」由宿主问提供方。
 */

/** 平台自己认识的唯一召唤来源：本机装着的专家包。其余 `provider` 一律是插件 id。 */
export const EXPERT_PACKAGE_SUMMON_PROVIDER = 'expert-package';

export interface SummonRef {
  /** `expert-package`，或提供这一条的插件 id。 */
  readonly provider: string;
  readonly id: string;
}

/**
 * 召唤目录里一张卡的**形状**：一位（`agent`）还是一组（`group`，带名单）。只决定卡片落在
 * 哪一组、用哪种图标；平台不据它推断任何协作语义。
 */
export const SUMMON_SHAPES = ['agent', 'group'] as const;
export type SummonShape = (typeof SUMMON_SHAPES)[number];

const PROVIDER_LIMIT = 214;
const ID_LIMIT = 256;

function textOf(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed === '' || trimmed.length > limit ? undefined : trimmed;
}

/**
 * 防御性解码一个召唤引用。**认不得一律按"不带"**（返回 `undefined`）：缺字段、空串、超长、
 * 或旧形状（`{ kind, id }`）都不猜——旧会话的召唤文档按「未召唤」处理（design §23.3）。
 */
export function summonRefOf(raw: unknown): SummonRef | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const { provider, id } = raw as { readonly provider?: unknown; readonly id?: unknown };
  const providerText = textOf(provider, PROVIDER_LIMIT);
  const idText = textOf(id, ID_LIMIT);
  return providerText === undefined || idText === undefined
    ? undefined
    : { provider: providerText, id: idText };
}

/** 两个引用是否指同一位（`null` / `undefined` 都算"不带"）。 */
export function sameSummonRef(
  left: SummonRef | null | undefined,
  right: SummonRef | null | undefined,
): boolean {
  if (left === undefined || left === null || right === undefined || right === null) {
    return (left ?? null) === (right ?? null);
  }
  return left.provider === right.provider && left.id === right.id;
}
