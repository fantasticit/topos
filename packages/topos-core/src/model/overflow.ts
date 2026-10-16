/**
 * 上下文超限的识别（design D3「请求超限」、tasks 7.2a）。
 *
 * **这是全模块唯一靠匹配错误文本做出的判定，因此它单独成文件。**
 *
 * 理由不是洁癖：至今没有一个兼容端点为「上下文超长」提供机器可读字段。实测某端点的
 * OpenAI 兼容路径回的是 `type: invalid_request_error` + `code: invalid_request_error`
 * ——与「模型名写错了」「参数缺失」用的是同一组码，从结构化字段上根本分不出来
 * （两条原文并排录在 `test/integration/fixtures/endpoint/openai-compat-errors.json`）。
 * 于是这张措辞表就是分流器本身：
 *
 *  - **漏一条措辞** = 一次本可以「裁剪历史后续跑」的运行被当成不可重试的失败直接终止；
 *  - **多一条过宽的措辞** = 一个字段名写错的请求被反复裁剪历史后重发。
 *
 * 两种代价不对称，但都真实存在，所以每一条都记明**它在哪个端点上被实际观察到**。
 * 没有出处的措辞一律不许加：凭想象补的正则只会让这张表看起来很全。
 *
 * 少数端点确实给了专用错误码（OpenAI 系的 `context_length_exceeded`），
 * 有就用——`CONTEXT_OVERFLOW_CODES` 优先于文本匹配，那条路比正则可靠得多。
 *
 * ## 换成官方 SDK 之后重新采过一遍（2026-08-14）
 *
 * 这不是形式主义：**匹配的对象变了**。从前匹配的是端点响应体的原文，现在匹配的是
 * SDK 拼出来的 `<状态码> <端点原文>`。任何锚定开头的正则都会在这次替换里整表失效，
 * 而失效的措辞表不报错、不告警，只会让一次本可裁剪续跑的运行被直接终止。
 *
 * 逐条复核结果：**本仓库实测的那两条已在新形状上重新命中**（出处标注里写明了路径），
 * 其余来自端点方文档的条目维持原样——没有新证据就不动，也不凭想象补新条目。
 */

/** 端点给出的专用错误码。**有码就不必猜文本**，这条路优先。 */
export const CONTEXT_OVERFLOW_CODES: readonly string[] = [
  'context_length_exceeded',
  'context_window_exceeded',
  'string_above_max_length',
];

export interface ContextOverflowPhrase {
  readonly pattern: RegExp;
  /** 在哪个端点上被实际观察到；`spec` 表示来自端点方的公开文档而非本仓库实测。 */
  readonly seenAt: string;
  /** 观察到的原文片段（已去掉任何标识信息）。 */
  readonly sample: string;
}

/**
 * 措辞表。**新增一条必须同时给出 `seenAt` 与 `sample`**——
 * 一条没有出处的正则，等于把一次未经验证的猜测写进了分流器。
 */
export const CONTEXT_OVERFLOW_PHRASES: readonly ContextOverflowPhrase[] = Object.freeze([
  {
    pattern: /maximum context/i,
    seenAt:
      'deepseek · 本仓库实测（2026-08-14 在 openai 兼容路径 /v1/chat/completions 上重采，原文逐字未变）',
    sample:
      "This model's maximum context length is 1048576 tokens. However, you requested " +
      '1500116 tokens (1500084 in the messages, 32 in the completion). ' +
      'Please reduce the length of the messages or completion.',
  },
  {
    pattern: /prompt is too long/i,
    seenAt: 'anthropic 官方端点 · spec',
    sample: 'prompt is too long: 215061 tokens > 204698 maximum',
  },
  {
    pattern: /context (length|window|limit)/i,
    seenAt: 'openai 兼容端点 · spec',
    sample: 'This model has a context length of 32768 tokens.',
  },
  {
    pattern: /too many (input )?tokens/i,
    seenAt: 'openai 兼容端点 · spec',
    sample: 'Too many input tokens for this model.',
  },
  {
    // 中间那段刻意留松（`.{0,40}`）：各家在"exceeds the"与"token"之间塞的定语
    // 五花八门（maximum / allowed / model's maximum number of）。收紧到具体词，
    // 就等于赌自己见过所有写法——而漏一条的代价是一次本可续跑的运行被直接终止。
    pattern: /exceeds? the .{0,40}(context|token)/i,
    seenAt: 'gemini / vertex 兼容层 · spec',
    sample: 'The input token count exceeds the maximum number of tokens allowed.',
  },
  {
    pattern: /reduce the length of the (messages|prompt|input)/i,
    seenAt: 'deepseek · 本仓库实测（同一条消息的后半句；2026-08-14 在 openai 兼容路径上重采）',
    sample: 'Please reduce the length of the messages or completion.',
  },
  {
    // 请求体超限（多半是历史里内联的图）。有的网关把 413 改包成 400，只剩这句话。
    pattern: /payload too large|request entity too large/i,
    seenAt: 'HTTP 413 的标准原因短语 · spec（RFC 9110 §15.5.14）',
    sample: 'Request Entity Too Large',
  },
  {
    pattern: /input length .{0,40}(exceed|too long|should be)/i,
    seenAt: 'dashscope / qwen 兼容端点 · spec',
    sample: 'Range of input length should be [1, 129024]',
  },
]);

/**
 * 只暴露正则的视图。
 *
 * 分流器只需要正则，出处只给读表的人看；但两者必须来自同一份数据，
 * 否则「表里记着七条、代码里跑着五条」这种事没有任何东西会报错。
 */
export const CONTEXT_OVERFLOW_PATTERNS: readonly RegExp[] = Object.freeze(
  CONTEXT_OVERFLOW_PHRASES.map((phrase) => phrase.pattern),
);

export function isContextOverflowCode(code: string | undefined): boolean {
  return code !== undefined && CONTEXT_OVERFLOW_CODES.includes(code);
}

export function isContextOverflowMessage(message: string): boolean {
  return CONTEXT_OVERFLOW_PATTERNS.some((pattern) => pattern.test(message));
}
