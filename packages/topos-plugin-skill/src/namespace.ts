/**
 * 专家自带技能的**命名空间**与**作用域**（`topos-expert-market` D3.5 ③，第 5 步）。
 *
 * ## 命名空间不是可选项
 *
 * 评审实测 `third/` 内部就有 **6 组重名**（`frontend-dev` 4 份、`fullstack-dev` 3、
 * `browser-use` 3、`minimax-docx` 3、`xlsx` 2、`impeccable` 2；33 个文件只有 22 个
 * 唯一名）——**装两个专家就撞**。而技能的多来源叠加走 `overlaySource`，语义是
 * **按名取第一个命中、后面的静默消失**：取到哪一份取决于叠加顺序，**没有任何地方
 * 会报错**。这与提示词层那条明文裁决（`assertUniqueIds`：「后注册的悄悄顶掉先注册
 * 的，是最难查的事故」）方向相反，同一个仓里两套相反的重名策略。
 *
 * 于是自带技能一律叫 `<插件id>/<技能名>`。命名空间顺带把重名抹平，也天然表达了
 * 它的作用域——模型在清单里看到 `ui-designer/frontend-dev`，就知道这一份是谁的。
 *
 * ## 跟着主人走
 *
 * **召唤了谁，谁的技能才进目录。** 按字节算的代价（评审实测）：今天 16 个内置技能
 * 的清单是 1,698 字符，`third/` 的 33 个自带技能全进是 7,525，合并 9,223（5.4×）。
 * 而这份清单整份渲染后**写进 `system.prompt` 事件正文**——它不只占上下文，还占
 * 会话日志，且**每一步都发**。
 *
 * ## 分隔符就是 `/`，而它必须拦在这一层
 *
 * 技能名此后会被拿去拼路径（`SkillSource.dirOf` → `<dir>/<name>/SKILL.md`）。
 * 带命名空间的名字**只在这一层存在**：`load` 收到 `a/b` 时先劈开，交给内层的永远是
 * 那个不含分隔符的裸名，内层那道 `isSafePathSegment` 因此一个字都不用放宽。
 */
import type { SkillSource } from './ports.js';

/** 命名空间与技能名之间的分隔符。**技能名本身不许含它**（`isSafePathSegment` 拦着）。 */
export const SKILL_NAMESPACE_SEPARATOR = '/';

/** 一份带命名空间的技能贡献。`namespace` 是贡献它的那个包的 id。 */
export interface NamespacedSkillContribution {
  readonly namespace: string;
  readonly source: SkillSource;
}

/** `ui-designer` + `frontend-dev` → `ui-designer/frontend-dev`。模型看到的就是这个。 */
export function namespacedSkillName(namespace: string, name: string): string {
  return `${namespace}${SKILL_NAMESPACE_SEPARATOR}${name}`;
}

/**
 * 劈开一个带命名空间的名字。**只劈第一个分隔符**，且两边都不许为空。
 *
 * 不认识的形态返回 `null` 而不是猜一个：一个裸名（`frontend-dev`）在这一层就该
 * 查无此人，否则「跟着主人走」当场失效——模型不写命名空间也能取到别人的技能。
 */
function splitNamespaced(value: string): { namespace: string; name: string } | null {
  const cut = value.indexOf(SKILL_NAMESPACE_SEPARATOR);
  if (cut <= 0 || cut === value.length - 1) {
    return null;
  }
  return { namespace: value.slice(0, cut), name: value.slice(cut + 1) };
}

/** 给一份来源套上命名空间。**内层收到的永远是裸名。** */
export function namespacedSkillSource(namespace: string, inner: SkillSource): SkillSource {
  const bare = (value: string): string | null => {
    const split = splitNamespaced(value);
    return split === null || split.namespace !== namespace ? null : split.name;
  };
  return Object.freeze({
    async load(name: string): Promise<string | null> {
      const own = bare(name);
      return own === null ? null : inner.load(own);
    },
    async dirOf(name: string): Promise<string | null> {
      const own = bare(name);
      return own === null ? null : ((await inner.dirOf?.(own)) ?? null);
    },
    async list(): Promise<readonly string[]> {
      return (await inner.list()).map((one) => namespacedSkillName(namespace, one));
    },
  });
}

/**
 * 把若干个包的自带技能合成**一层**。
 *
 * **这里没有"谁盖过谁"这件事**，因为命名空间已经把撞车消掉了：两个包各带一份
 * `frontend-dev`，在这一层是 `a/frontend-dev` 与 `b/frontend-dev` 两条并列的名字。
 * 这正是命名空间存在的理由——`overlaySource` 那条路上，后面那一份会静默消失。
 */
export function expertSkillLayer(
  contributions: readonly NamespacedSkillContribution[],
): SkillSource {
  // **每一份都先套上自己的命名空间**，此后这一层里的名字全都是带前缀的形态。
  const wrapped = contributions.map(
    (one) => [one.namespace, namespacedSkillSource(one.namespace, one.source)] as const,
  );
  const find = (name: string): SkillSource | undefined => {
    const split = splitNamespaced(name);
    return split === null
      ? undefined
      : wrapped.find(([namespace]) => namespace === split.namespace)?.[1];
  };
  return Object.freeze({
    async load(name: string): Promise<string | null> {
      return (await find(name)?.load(name)) ?? null;
    },
    async dirOf(name: string): Promise<string | null> {
      return (await find(name)?.dirOf?.(name)) ?? null;
    },
    async list(): Promise<readonly string[]> {
      const lists = await Promise.all(wrapped.map(async ([, source]) => source.list()));
      return Object.freeze([...new Set(lists.flat())]);
    },
  });
}

/**
 * 这一次运行**真正看得见**的技能：常规三层，加上**被召唤的那一位**自带的那些。
 *
 * ## 第三个参数是**命名空间**，不是团队名——这一条曾经让整条链恒空转
 *
 * 它的名字从前叫 `summoned`，而宿主递进来的是「这一段会话带着哪个**团队**」那个
 * 字段的值。命名空间是**贡献这份技能的那个包的 id**（`<插件id>/<技能名>`），
 * 两者是两个不同的名字空间：`namespace === summoned` 于是永远为假，函数恒走早返回、
 * 原样吐回入参，**32 份自带技能正文一条都进不了模型**——而它一个字都不报错，
 * 因为"原样返回"正是没召唤时的正确行为（`topos-expert-market` 已知口子 ①）。
 *
 * 改名不是洁癖：这个参数是 `string` 类型，两个名字空间的取值形状一模一样，
 * 编译器帮不上任何忙，唯一挡得住第二次的是这个名字与这段话。
 *
 * ## 没召唤时原样返回入参
 *
 * **不是叠一层空的**：叠一层空的会把 `dirOf` 这类只在具体实现上的能力挡在包装后面，
 * 而"这台机器上没有专家包"是最常见的形态，不该为它改变任何行为
 * （与 `expertsWithPlugins` 同一条）。
 */
export function skillsFollowingSummon(
  base: SkillSource,
  contributions: readonly NamespacedSkillContribution[],
  /** 被召唤那一位的**包 id**。与 `NamespacedSkillContribution.namespace` 同一个名字空间。 */
  namespace: string | null | undefined,
): SkillSource {
  const own = contributions.filter((one) => one.namespace === namespace);
  if (namespace === null || namespace === undefined || own.length === 0) {
    return base;
  }
  const layer = expertSkillLayer(own);
  return Object.freeze({
    async load(name: string): Promise<string | null> {
      return (await base.load(name)) ?? (await layer.load(name));
    },
    async dirOf(name: string): Promise<string | null> {
      return (await base.dirOf?.(name)) ?? (await layer.dirOf?.(name)) ?? null;
    },
    async list(): Promise<readonly string[]> {
      const [own_, extra] = await Promise.all([base.list(), layer.list()]);
      return Object.freeze([...own_, ...extra]);
    },
  });
}

/**
 * **还没被召唤、因此这一刻一条都看不见**的那些技能名。
 *
 * 技能页上那句「另有 N 个技能随已装专家提供，召唤后可用」的数据就是它。这条配套
 * 是必需的、不是装饰：用户的动作是去技能页找，不是去专家详情里找——把答案放在
 * 他不会去的地方等于没放。
 */
export async function dormantSkillNames(
  contributions: readonly NamespacedSkillContribution[],
  /** 被召唤那一位的**包 id**（同 {@link skillsFollowingSummon}）。不给即"一个都没召唤"。 */
  namespace?: string | null | undefined,
): Promise<readonly string[]> {
  const dormant = contributions.filter((one) => one.namespace !== namespace);
  return expertSkillLayer(dormant).list();
}
