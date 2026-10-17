/**
 * 组合根的结构化错误。
 *
 * 与 `ScopeError` / `StoreError` 同样带机器可读的 `code`：装配失败与作用域失效
 * 会被上层翻译成协议里的通知或直接终止运行，靠匹配错误文案做这件事迟早失效。
 */

export const COMPOSITION_ERROR_CODES = [
  /** 作用域已关闭，仍试图用它装配下层或执行动作。 */
  'CONTEXT_DISPOSED',
  /** 配置里的存储提供方无法识别。 */
  'UNKNOWN_STORAGE_PROVIDER',
  /** 配置里的提示词端口无法识别。 */
  'UNKNOWN_PROMPT_PROVIDER',
  /** 配置里的沙箱提供方无法识别。 */
  'UNKNOWN_SANDBOX_PROVIDER',
  /** 工作区不存在，且调用方明确要求不自动创建。 */
  'WORKSPACE_NOT_FOUND',
  /** 运行标识非法（空或纯空白）。 */
  'INVALID_RUN_ID',
  /**
   * 要装配 agent，却没有任何模型端点。
   *
   * 在装配处就拒绝，而不是等第一次模型调用才发现：后者会让一次已经写进日志、
   * 已经开销了工作区的运行以一个看起来像端点故障的错误收场。
   */
  'MODEL_TRANSPORT_MISSING',
  /**
   * 插件递进来的装配标志与核心闭集重名。
   *
   * 不拒的话核心那一份会赢（`{ ...extraFlags, ...flags }`），现象是"装了插件，
   * 那一节永远不出现"，而**没有任何一处报错**。这条错误的全部意义就是把它变响。
   */
  'PROMPT_FLAG_SHADOWED',
  /**
   * 插件递进来的模板变量与核心闭集重名。
   *
   * 与 `PROMPT_FLAG_SHADOWED` 同源，但后果**更难看出来**：标志被核心压掉的结果是
   * 整节消失，变量被压掉的结果是那一节**照常渲染、事实被掏空**（成员组三样的兜底是
   * 空串）。这条错误的全部意义就是把它变响。
   */
  'PROMPT_VAR_SHADOWED',
  /**
   * 两个内核插件贡献了同名的专家。
   *
   * 与上面两条同源，但这里**没有"谁更靠近具体场景"这句话可讲**：工作区盖过用户级、
   * 用户级盖过内置，那是叠加链本来的语义；而两个平级的插件之间，赢家只能由目录
   * 枚举顺序决定——那不是任何人做过的决定。静默的后果是模型照着 A 的描述派出了
   * B 的人，**而它不报错**（提示词那边同一条早就写死了：「后注册的悄悄顶掉先注册的，
   * 是最难查的事故」）。这条错误的全部意义就是把它变响，并指出是哪两个插件。
   */
  'PLUGIN_EXPERT_SHADOWED',
] as const;

export type CompositionErrorCode = (typeof COMPOSITION_ERROR_CODES)[number];

export class CompositionError extends Error {
  readonly code: CompositionErrorCode;

  constructor(code: CompositionErrorCode, message: string) {
    super(message);
    this.name = 'CompositionError';
    this.code = code;
  }
}

/** 类型守卫：可选地同时匹配错误码。 */
export function isCompositionError(
  value: unknown,
  code?: CompositionErrorCode,
): value is CompositionError {
  if (!(value instanceof CompositionError)) {
    return false;
  }
  return code === undefined || value.code === code;
}
