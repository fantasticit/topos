/**
 * **派生运行的投影口**：一次运行派生出另一次运行时，配置里**别人家**
 * 的那几样由它们的主人自己裁。
 *
 * ## 为什么要有这个口子
 *
 * 派生配置是 `{ ...base, 覆盖若干 }`——`extensions` 口袋与 `promptContext.flags` 一并顺着
 * `...base` 下去。派生的那一方只认识自己的键，不认识别人的；而别人的键原样留着的后果是
 * 「文本与事实不同条件」：父运行上某块能力的角色配置与标志，会让它那一节提示词渲染给一个并不
 * 担任那个角色的派生运行。派生方不能为此去依赖那块能力的包，core 也不认识任何一个具体插件
 * ——缺的是一个**领域无关**的点，让每块能力在「被派生」的那一刻说一句自己的话。
 *
 * ## 形状
 *
 * 与 `agentExtensions` / `toolExtensions` 同一条路：**投影器是配置字段**，由插件在运行附件里
 * 挂上、随 `...base` 一层层传给派生出去的运行（孙辈照样经过投影）。派生方造完自己的配置后调
 * `projectDerivedRunConfig`，按挂上的顺序依次过一遍。
 *
 * ## 只许收窄
 *
 * 投影器只看得见、只改得了两样：`extensions` 口袋与提示词标志。沙箱档位、可写根、工具白名单
 * 这些归派生方，投影器碰不到。两样也都只许收窄——
 *
 *  - `extensions`：只许删键；留下的键必须是**同一个引用**，不许多出键、也不许换值。多出或换掉
 *    一个值，等于凭空改写派生运行的某块能力，而那块能力的主人在派生的这一刻并没有被问过。
 *  - 标志：只许由真变假（或给一个缺席的标志写上假），**不许删、不许由假或缺席变真**。删掉一个
 *    标志会让装配按缺省值取它，那不在投影器的权限里。
 *
 * 越界即抛：投影器是同进程同信任级的插件代码，越界是实现错误，不是可以降级的运行时状况。
 */
import type { AgentConfig } from './agent.js';

/** 这一次派生的身份：派生方给的会话记号（与 `derivedSessionIdOf` 的 `mark` 同一个词）。 */
export interface DerivedRun {
  readonly mark: string;
}

/** 投影器看得见的那两样。 */
export interface DerivedRunView {
  readonly extensions: Readonly<Record<string, unknown>>;
  readonly flags: Readonly<Record<string, boolean>>;
}

/** 一块能力在「被派生」时裁自己的那几样。返回值只许比入参窄（见文件头）。 */
export type DerivedRunProjector = (derived: DerivedRun, view: DerivedRunView) => DerivedRunView;

export class DerivedRunProjectionError extends Error {
  readonly code = 'DERIVED_RUN_PROJECTION_WIDENED';

  constructor(what: string) {
    super(`DERIVED_RUN_PROJECTION_WIDENED：派生运行投影只许收窄，却放宽了 ${what}`);
    this.name = 'DerivedRunProjectionError';
  }
}

function assertNarrowed(before: DerivedRunView, after: DerivedRunView): void {
  const changed = Object.keys(after.extensions).find(
    (key) =>
      !Object.hasOwn(before.extensions, key) || after.extensions[key] !== before.extensions[key],
  );
  if (changed !== undefined) {
    throw new DerivedRunProjectionError(`extensions.${changed}`);
  }
  const dropped = Object.keys(before.flags).find((name) => !Object.hasOwn(after.flags, name));
  if (dropped !== undefined) {
    throw new DerivedRunProjectionError(`标志 ${dropped}（删掉了）`);
  }
  const raised = Object.entries(after.flags).find(
    ([name, value]) => value && before.flags[name] !== true,
  );
  if (raised !== undefined) {
    throw new DerivedRunProjectionError(`标志 ${raised[0]}`);
  }
}

/**
 * 派生配置过一遍它身上挂着的全部投影器。没挂任何投影器时原样返回同一个对象。
 *
 * 调用点是**派生方**：造完自己那份派生配置之后、交给 `createAgent` 之前。
 */
export function projectDerivedRunConfig(source: AgentConfig, derived: DerivedRun): AgentConfig {
  // 组合根的延迟组退回原因只属于父运行那一次装配：派生运行不照抄留痕。
  const config: AgentConfig =
    source.deferredToolGroupRejections === undefined
      ? source
      : { ...source, deferredToolGroupRejections: undefined };
  const projectors = config.derivedRunProjectors ?? [];
  if (projectors.length === 0) {
    return config;
  }
  const initial: DerivedRunView = {
    extensions: config.extensions ?? {},
    flags: config.promptContext?.flags ?? {},
  };
  const projected = projectors.reduce<DerivedRunView>((view, project) => {
    const next = project(derived, view);
    assertNarrowed(view, next);
    return next;
  }, initial);
  return {
    ...config,
    ...(config.extensions === undefined && Object.keys(projected.extensions).length === 0
      ? {}
      : { extensions: Object.freeze({ ...projected.extensions }) }),
    promptContext: {
      ...config.promptContext,
      flags: Object.freeze({ ...projected.flags }),
    },
  };
}
