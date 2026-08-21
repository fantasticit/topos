/**
 * 可覆盖 id 的显式白名单：让一份外来正文**按名替换**装配面里的某一节。
 *
 * 为什么非要造这个东西——本仓今天「替换一节」三条路全堵死：
 *
 *  1. 交一份同 id 的节：`assertUniqueIds` 撞 id 直接抛（「后注册的悄悄顶掉先注册的，
 *     是最难查的提示词事故」）。
 *  2. `builtinPrompts: false`：那是**整目录替换**，换掉人格节会把安全约束与语言节
 *     一起换掉。
 *  3. 走插件贡献：`PLUGIN_ORDER_RANGE` 下界高于 `SAFETY_SECTION_ORDER`，
 *     插件的正文在结构上够不到人格节那一格。
 *
 * 三条都堵死的结果不是「做不了」，而是**退化成追加**——order 5 的「你是 Topos」
 * 和 order 5x 的「你是 UI Designer」同时在场，两节 id 不同、order 合法、装配成功。
 * 现象只有一个：这个专家有时候像它、有时候不像；而**没有任何一处会报错、
 * 没有任何一条用例会红**。这个模块的全部意义就是把那条路开出来并且只开这么宽。
 *
 * 三条设计取舍：
 *
 *  - **白名单是一份显式常量，不是一条规则。**「order < 安全约束节的都可覆盖」这种
 *    规则会在有人新加一节 order 30 的工具纪律时自动把它变成可覆盖，而那次改动里
 *    没有任何一处写着「这一节可以被专家换掉」。加一个可覆盖 id 必须是一次显式改动，
 *    改动本身就是那次裁决。
 *  - **位置由白名单定，覆盖方带不进自己的 order。** 覆盖方若能自选位置，最省事的
 *    落法就是把人格塞到 [50, 89] 里，于是它排在安全约束之后——正是上面那个不响的
 *    失败形态。所以 `PromptSectionOverride` 上**没有 order 字段**可填。
 *  - **覆盖方也带不进 `when`。** 条件为假时那一格会整个空掉，而「专家的人格节静静
 *    地不出现」与追加一样不响。要有条件的节，走 md 文件那条路。
 */
import type { PromptSection } from './section.js';
import { PromptError, renderTemplate } from './section.js';

/**
 * 人格那一节的 id。
 *
 * 拎成常量不是为了少打几个字，而是因为**它有第二个使用点**：一份 `agents/<name>.md`
 * 的正文转成覆盖时要填的就是它（`expert/agent-file.ts` 的 `personaOverrideOf`）。
 * 那边再写一遍字面量的话，两处会在不同的时候各自变，而改错的那一次的现象是
 * 「覆盖静静地不生效」——刚好是本文件要防的那一类。
 */
export const PERSONA_SECTION_ID = 'persona';

/**
 * **唯一真相**：哪些节允许被外来正文按名替换，以及替换后落在哪一格。
 *
 * 今天只有人格节一个。`order: 5` 与 `packages/topos-host/prompts/05-persona.md`
 * 的 frontmatter 一致——两者不一致时以这里为准，因为覆盖发生在原节缺席时也要成立
 * （不装人格节的宿主同样召唤得动专家）。
 */
export const OVERRIDABLE_SECTION_ORDERS: Readonly<Record<string, number>> = Object.freeze({
  [PERSONA_SECTION_ID]: 5,
});

/**
 * 一份覆盖：把 `id` 那一节的正文整个换成 `body`。
 *
 * 刻意只有三个字段。没有 `order`、没有 `when`——见文件头第二、三条取舍。
 */
export interface PromptSectionOverride {
  /** 要替换掉哪一节。必须在 `OVERRIDABLE_SECTION_ORDERS` 里，否则当场抛。 */
  readonly id: string;
  /** 这份正文从哪来。进指纹与 `system.prompt` 事件的 `sections`，遥测靠它归因。 */
  readonly source: string;
  /** 正文原文。插值与 md 里的节同一套（`{{name}}`，缺变量抛错）。 */
  readonly body: string;
}

function assertOverridable(override: PromptSectionOverride): number {
  /*
   * **`hasOwnProperty` 而不是 `!== undefined`。**
   *
   * 直接在对象字面量上查会连 `Object.prototype` 上的东西一起认下来：独立评审实测
   * `constructor` / `__proto__` / `toString` / `valueOf` **四个 id 全部过闸**，而
   * `__proto__` 那次拿到的 order 是一个对象，`compareSections` 的 `a.order - b.order`
   * 得 NaN、V8 视为相等，于是那一节留在队尾——**排在安全约束之后，零报错**。
   *
   * 那正是这道闸自称要防的形态。一道声称是白名单的闸接受了白名单之外的 id，
   * 是白名单这个说法本身不成立。
   */
  const order = Object.prototype.hasOwnProperty.call(OVERRIDABLE_SECTION_ORDERS, override.id)
    ? OVERRIDABLE_SECTION_ORDERS[override.id]
    : undefined;
  if (order === undefined) {
    const allowed = Object.keys(OVERRIDABLE_SECTION_ORDERS).join(' / ');
    throw new PromptError(
      'SECTION_NOT_OVERRIDABLE',
      `提示词节 ${override.id} 不许被覆盖（来源 ${override.source}）；` +
        `可覆盖的只有 ${allowed}。专家换得掉「你是谁、你怎么干活」，` +
        '换不掉「这台机器上的规矩」。',
      {
        id: override.id,
        source: override.source,
        allowed: Object.keys(OVERRIDABLE_SECTION_ORDERS),
      },
    );
  }
  return order;
}

function sectionOf(override: PromptSectionOverride, order: number): PromptSection {
  return {
    id: override.id,
    order,
    source: override.source,
    render: (vars: Readonly<Record<string, string>>) =>
      renderTemplate(override.body, vars, override.source),
  };
}

/**
 * 应用覆盖：白名单校验 → **把被替换的原节剔出装配面** → 换上覆盖节。
 *
 * 剔除是这件事的要点。留着原节就退化成追加，而追加不响（见文件头）。
 * 两份覆盖抢同一格不在这里判——它们会以同一个 id 一起进装配面，
 * 由 `assertUniqueIds` 抛 `DUPLICATE_SECTION_ID`，与「两个目录贡献同一个 id」
 * 走同一条既有裁决，不必在这里再造一条。
 */
export function applySectionOverrides(
  sections: readonly PromptSection[],
  overrides: readonly PromptSectionOverride[],
): readonly PromptSection[] {
  if (overrides.length === 0) {
    return sections;
  }
  const replaced = overrides.map((override) => sectionOf(override, assertOverridable(override)));
  const overriddenIds = new Set(replaced.map((entry) => entry.id));
  const kept = sections.filter((entry) => !overriddenIds.has(entry.id));
  return [...kept, ...replaced];
}
