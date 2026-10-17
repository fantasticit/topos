/**
 * 专家的**展示面**：`ExpertConfig`（可能什么展示字段都没写）→ 一份**每一栏都有值**的
 * 视图（`topos-expert-market` D1 / 第 6 步）。
 *
 * ## 为什么单独一个类型，而不是让界面自己 `?? ` 一下
 *
 * 与 `ResolvedExpert` 分开 `ExpertConfig` 是同一条理由：**配置是声明，视图是事实**。
 * 回退若散在使用点，「这位专家在卡片上叫什么」这个问题在目录页、详情弹窗、召唤芯片
 * 三处各答一遍，而三遍必然漂移——本仓已经有过这种事（工具名的三张表至今不同步）。
 *
 * ## 回退链，三条，各有各的理由
 *
 *  - **`displayDescription` → `description`**：D1 的核心裁决。8 份内置资产一个字不改
 *    仍要照常显示，而回退的结果是"卡片上话有点长"，不是坏掉。**回退必须无痕**——
 *    不是显示"（未提供简介）"：那句话把一次正常的降级演成了一处缺陷。
 *  - **`profession` → `name`**：认不出的原样显示标识，与界面那侧
 *    （`expertIdentityOf` 的兜底）逐字同一条纪律——硬造一个中文名比露出标识更糟，
 *    用户至少还能拿原名去搜。
 *  - **`displayName` → `profession`**：裁决③，**本轮不给 8 位内置专家起人名**。
 *    本仓的专家是「一组能力的命名组合」（`types.ts` 开篇），不是一个人格：D3.5 那步
 *    （`agents/*.md` 带正文人格）还没落地，此刻起名字没有所指。卡片上只显示职业，
 *    与今天转录里显示的一模一样，零回归；等专家真有了正文人格，`displayName` 这一栏
 *    原地就能填。
 *
 * `avatar` / `category` **没有回退**：它们缺席时正确的下一步是"不画"，
 * 而一个空串会被下游当成"有一张空头像"，画出来是一块空白。
 */
import type { ExpertConfig, ExpertName } from './types.js';

export interface ExpertDisplay {
  /** 专家标识。**召唤与派派生运行认的是它**，不是下面那些给人看的字。 */
  readonly name: ExpertName;
  /** 人名。缺省即职业。 */
  readonly displayName: string;
  /** 职业。缺省即标识。 */
  readonly profession: string;
  /** 给用户看的一句话。缺省即 `description` 原文。 */
  readonly displayDescription: string;
  /** 相对包目录的头像路径。**没有就是没有**——取不到头像不是错。 */
  readonly avatar?: string | undefined;
  readonly tags: readonly string[];
  readonly quickPrompts: readonly string[];
  readonly category?: string | undefined;
}

/**
 * 把一份配置的展示面算出来。**纯函数、不读盘**：同一份配置在任何地方算出的
 * 都是同一张卡片。
 */
export function expertDisplayOf(config: ExpertConfig): ExpertDisplay {
  const profession = config.profession ?? config.name;
  return Object.freeze({
    displayDescription: config.displayDescription ?? config.description,
    displayName: config.displayName ?? profession,
    name: config.name,
    profession,
    quickPrompts: Object.freeze([...(config.quickPrompts ?? [])]),
    tags: Object.freeze([...(config.tags ?? [])]),
    ...(config.avatar === undefined ? {} : { avatar: config.avatar }),
    ...(config.category === undefined ? {} : { category: config.category }),
  });
}
