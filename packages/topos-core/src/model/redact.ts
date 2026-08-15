/**
 * 错误消息的凭证脱敏——**传输层构造错误时的必经一步**。
 *
 * 起因是一次真端点实测：某兼容端点在 401 响应里**把提交上去的 key 回显在文案里**，
 * 形如 `Your api key: ****pose is invalid`。而 `ModelError.message` 会一路走到
 * `ToposError.message`，再进事件流、日志与现场导出——**凭证片段就这样出了进程**。
 *
 * ## 这与「保留下层结构化错误」不冲突
 *
 * 那条铁律（design D3）禁止的是**把结构化错误替换成自己最近的泛化分类**：丢掉
 * `code`、`category`、HTTP 状态，让宿主再也认不出这是哪一类失败。脱敏动的是**消息
 * 文本里的敏感片段**，结构化字段一个不动，分流能力分毫不减。两件事正交。
 *
 * ## 为什么留占位符而不是删掉
 *
 * 无声删除会让读日志的人以为端点原本就是那么说的，于是拿着一句被剪过的话去排障。
 * 留下 `[redacted]` 是在说「这里原本有东西，被我们抹掉了」——它本身就是一条信息。
 *
 * ## 保守优先，但不做「高熵长串」这一类
 *
 * 宁可多脱一点：掩码回显、键名上下文、厂商前缀、认证方案头全部照脱，哪怕会误伤
 * `**加粗**` 这种 markdown。但**刻意不加**「任何 24 位以上的高熵串一律脱敏」那条
 * 看似最保守的规则——本包的对象定位符就是 64 位 SHA-256，工具输出溢出后错误里带的
 * 正是它；那条规则会把每一个定位符、每一个消息 id、每一个 UUID 都抹成
 * `[redacted]`，脱到最后错误消息里只剩语气词。需要更狠的部署用 `extra` 自己加。
 */

/** 抹掉之后留下的痕迹。**不要改成空串**：无声删除比留痕更危险。 */
export const REDACTION_PLACEHOLDER = '[redacted]';

export interface RedactionRule {
  /** 规则名，出现在测试与审计里；不影响行为。 */
  readonly name: string;
  readonly pattern: RegExp;
  /** 替换式。保留可辨识的前缀（如 `Bearer`）让人看得出这里原本是什么。 */
  readonly replacement: string;
}

/**
 * 内置规则表。**顺序即应用顺序**，每条都记明它针对的是哪种真实形态。
 *
 * 所有模式都排除引号（`"` / `'`）：错误正文常常是一整段 JSON，吃掉一个引号会让
 * 它从「能被解析的诊断」变成「一段坏字符串」，而排障的第一步往往就是解析它。
 */
export const REDACTION_RULES: readonly RedactionRule[] = Object.freeze([
  {
    // 端点把凭证掩码后回显：`****pose`、`****-000`、`sk-****abcd`。
    // **这是本表存在的直接原因**，也是唯一一条不依赖凭证长度与前缀的规则。
    name: 'masked-echo',
    pattern: /[^\s"']*\*{2,}[^\s"']*/g,
    replacement: REDACTION_PLACEHOLDER,
  },
  {
    // 认证方案头：`Bearer eyJ…`、`Basic dXNlcjpwYXNz`。方案名留着——
    // 「这里原本是一个 Bearer 令牌」是排障要用的信息，令牌本身不是。
    name: 'auth-scheme',
    pattern: /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._\-+/=]{6,}/gi,
    replacement: `$1 ${REDACTION_PLACEHOLDER}`,
  },
  {
    // 键名上下文：`api key: xxx`、`x-api-key=xxx`、`client secret is xxx`。
    // 分隔符允许 `:` `=` 与英文的 `is`——实测那条原文用的正是 `api key: ****pose`。
    name: 'keyed-value',
    pattern:
      /\b((?:x-)?api[\s_-]?key|access[\s_-]?token|auth(?:orization)?[\s_-]?token|client[\s_-]?secret|secret|password|passwd|credential)(["']?\s*(?:[:=]|is)\s*["']?)([^\s"',;)]{3,})/gi,
    replacement: `$1$2${REDACTION_PLACEHOLDER}`,
  },
  {
    // 带厂商前缀的令牌。前缀是公开约定，长度门槛压到 6 位即可覆盖各家短 key。
    name: 'vendor-prefixed',
    pattern:
      /\b(?:sk|pk|rk|gsk|xai|hf|r8|pplx|ghp|gho|ghs|ghu|ghr|github_pat|glpat)[-_][A-Za-z0-9_-]{6,}/g,
    replacement: REDACTION_PLACEHOLDER,
  },
  {
    // 无分隔符的厂商形态：Google 的 `AIza…`、AWS 的 `AKIA…` / `ASIA…`。
    name: 'vendor-bare',
    pattern: /\b(?:AIza[A-Za-z0-9_-]{16,}|A[KS]IA[A-Z0-9]{12,})/g,
    replacement: REDACTION_PLACEHOLDER,
  },
]);

/** 已知凭证参与匹配的最短长度。太短的"凭证"不是凭证，是把整段文本剪成碎片的刀。 */
const MIN_SECRET_LENGTH = 8;

/** 已知凭证的**片段**参与匹配的最短长度。 */
const DEFAULT_MIN_FRAGMENT = 6;

export interface RedactOptions {
  /**
   * 已知的凭证原值（通常就是本次请求用的 key）。
   *
   * 除全值外，还会抹掉它长度 ≥ `minFragment` 的**前缀与后缀**——端点回显的往往
   * 只是尾部几位。短于 `MIN_SECRET_LENGTH` 的值一律忽略：拿一个两三字符的"凭证"
   * 去全文替换，只会把消息剁碎，且几乎必然误伤。
   */
  readonly secrets?: readonly string[] | undefined;
  /** 片段最短长度，缺省 6。调低会显著增加误伤（4 位英数常常是个正常单词）。 */
  readonly minFragment?: number | undefined;
  /** 部署方自带的额外规则，接在内置规则之后。 */
  readonly extra?: readonly RedactionRule[] | undefined;
}

/**
 * 一个凭证的全部待抹片段：全值在前，随后是由长到短的前缀与后缀。
 *
 * 由长到短是必要的：先抹短片段会在原文里留下一截更长的、已经被切开的残骸。
 */
function fragmentsOf(secret: string, minFragment: number): readonly string[] {
  const seen = new Set<string>([secret]);
  for (let length = secret.length - 1; length >= minFragment; length -= 1) {
    seen.add(secret.slice(0, length));
    seen.add(secret.slice(secret.length - length));
  }
  return [...seen].sort((left, right) => right.length - left.length);
}

/**
 * 抹掉文本里的凭证。**结构化字段不在本函数的职责范围内，也不该在。**
 *
 * 幂等：占位符本身不会被任何一条规则再次命中。
 */
export function redactSecrets(text: string, options: RedactOptions = {}): string {
  let output = text;
  const minFragment = Math.max(options.minFragment ?? DEFAULT_MIN_FRAGMENT, 3);

  // 用字面量替换而不是拼正则：凭证里出现 `+` `/` `.` 是常态（base64、JWT），
  // 拼进正则就得先转义，而漏转一个字符就是一次**静默失效的脱敏**。
  for (const secret of options.secrets ?? []) {
    if (secret.length < MIN_SECRET_LENGTH) {
      continue;
    }
    for (const fragment of fragmentsOf(secret, minFragment)) {
      output = output.replaceAll(fragment, REDACTION_PLACEHOLDER);
    }
  }

  for (const rule of [...REDACTION_RULES, ...(options.extra ?? [])]) {
    output = output.replace(rule.pattern, rule.replacement);
  }
  return output;
}
