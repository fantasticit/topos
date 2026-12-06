import type { ApprovalMatcher } from '../protocol/requests.js';
import {
  commandGlobMatches,
  parseApprovalCommands,
  validCommandPatterns,
} from './command-pattern.js';
import {
  APPROVAL_DECISION_SOURCES,
  APPROVAL_MODES,
  APPROVAL_MODE_SOURCES,
  TOOL_EFFECTS,
  type ApprovalDecisionSource,
  type ApprovalMode,
  type ApprovalModeSource,
  type ApprovalRule,
  type ToolEffect,
} from '../protocol/security.js';

export { APPROVAL_DECISION_SOURCES, APPROVAL_MODES, APPROVAL_MODE_SOURCES, TOOL_EFFECTS };
export type {
  ApprovalDecisionSource,
  ApprovalMatcher,
  ApprovalMode,
  ApprovalModeSource,
  ApprovalRule,
  ToolEffect,
};

export interface ApprovalPolicyInput {
  readonly mode: ApprovalMode;
  readonly modeSource: ApprovalModeSource;
  readonly effect: ToolEffect;
  readonly target: ApprovalMatcher;
  /**
   * 发起这次调用的工具，以及这次运行的沙箱模式。`tool` 规则绑定这两样，
   * 完全访问免人工审批也以实际运行的沙箱模式为准。
   * ——它们都不在 `target` 上（`command` 只带命令哈希，`exact-call` 只带入参摘要）。
   *
   * 两个都可缺省：拿不到就当没有这一档规则（fail-closed），而不是拿一个缺省值去凑。
   */
  readonly toolId?: string | undefined;
  readonly sandboxMode?: 'read-only' | 'workspace-write' | 'danger-full-access' | undefined;
  /** 仅用于当前裁决的冻结命令，不写入会话匹配目标。 */
  readonly command?: string | undefined;
  readonly searchesDescendants?: boolean | undefined;
  /** 工具声明对 `network` 目标只做只读取用；只有它才走标准模式的网络读取放行。 */
  readonly networkAccess?: 'read' | undefined;
  readonly rules: readonly ApprovalRule[];
  readonly unattended: boolean;
  /**
   * 本次运行的预批准带 `networkAccess: 'read'`：无人值守时，声明只读的网络取用按同一条判据
   * 放行。缺省即否（收紧的那一侧）。只在标准模式里被读，严格模式不受影响。
   */
  readonly unattendedNetworkRead?: boolean | undefined;
  readonly hardBlocked: boolean;
  readonly taskPreapproved: boolean;
  /** 边界守卫或工具安全声明已把本次调用标为敏感。 */
  readonly boundaryRequired?: boolean | undefined;
  /** 只认人工当场的单次放行（`ApprovalSubject.userOnce`）。 */
  readonly userOnce?: boolean | undefined;
  /** 人工放行时可选本次任务期间（`ApprovalSubject.userSessionGrant`），本会话允许规则因此生效。 */
  readonly userSessionGrant?: boolean | undefined;
}

export interface ApprovalPolicyDecision {
  readonly action: 'allow' | 'deny' | 'prompt';
  readonly source: ApprovalDecisionSource;
  readonly matchedRuleId?: string | undefined;
  readonly matchedRuleIds?: readonly string[] | undefined;
  readonly matchedRuleScope?: ApprovalRule['scope'] | undefined;
  readonly mode: ApprovalMode;
  readonly modeSource: ApprovalModeSource;
}

function normalizedPath(value: string): string {
  const slashPath = value.replaceAll('\\', '/').replace(/\/{2,}/g, '/');
  const withoutTrailingSlash = slashPath.length > 1 ? slashPath.replace(/\/+$/u, '') : slashPath;
  return /^[A-Za-z]:\//u.test(withoutTrailingSlash)
    ? withoutTrailingSlash.toLocaleLowerCase('en-US')
    : withoutTrailingSlash;
}

function pathMatcherMatches(
  matcher: Extract<ApprovalMatcher, { readonly kind: 'path' }>,
  target: Extract<ApprovalMatcher, { readonly kind: 'path' }>,
): boolean {
  if (matcher.access !== target.access) {
    return false;
  }
  const root = normalizedPath(matcher.root);
  const path = normalizedPath(target.root);
  return path === root || path.startsWith(root.endsWith('/') ? root : `${root}/`);
}

type MatcherCheck = (matcher: ApprovalMatcher, target: ApprovalMatcher) => boolean;

const MATCHER_CHECKS: Readonly<Record<ApprovalMatcher['kind'], MatcherCheck>> = {
  // 模式只能结合当前冻结原文评估，不能把另一个模式当成执行目标。
  'command-pattern': () => false,
  path(matcher, target) {
    return pathMatcherMatches(
      matcher as Extract<ApprovalMatcher, { readonly kind: 'path' }>,
      target as Extract<ApprovalMatcher, { readonly kind: 'path' }>,
    );
  },
  command(matcher, target) {
    const left = matcher as Extract<ApprovalMatcher, { readonly kind: 'command' }>;
    const right = target as Extract<ApprovalMatcher, { readonly kind: 'command' }>;
    return (
      left.shell === right.shell &&
      normalizedPath(left.cwd) === normalizedPath(right.cwd) &&
      left.sandboxMode === right.sandboxMode &&
      left.commandHash === right.commandHash
    );
  },
  'external-tool'(matcher, target) {
    const left = matcher as Extract<ApprovalMatcher, { readonly kind: 'external-tool' }>;
    const right = target as Extract<ApprovalMatcher, { readonly kind: 'external-tool' }>;
    const sameService =
      left.provider === right.provider &&
      left.service === right.service &&
      left.configDigest === right.configDigest;
    return sameService && (left.tool === undefined || left.tool === right.tool);
  },
  network(matcher, target) {
    const left = matcher as Extract<ApprovalMatcher, { readonly kind: 'network' }>;
    const right = target as Extract<ApprovalMatcher, { readonly kind: 'network' }>;
    const protocol = left.protocol.replace(/:$/u, '').toLocaleLowerCase('en-US');
    const targetProtocol = right.protocol.replace(/:$/u, '').toLocaleLowerCase('en-US');
    const host = left.host.replace(/\.$/u, '').toLocaleLowerCase('en-US');
    const targetHost = right.host.replace(/\.$/u, '').toLocaleLowerCase('en-US');
    return protocol === targetProtocol && host === targetHost && left.port === right.port;
  },
  'bulk-delete'(matcher, target) {
    const left = matcher as Extract<ApprovalMatcher, { readonly kind: 'bulk-delete' }>;
    const right = target as Extract<ApprovalMatcher, { readonly kind: 'bulk-delete' }>;
    return (
      normalizedPath(left.root) === normalizedPath(right.root) && right.maxCount <= left.maxCount
    );
  },
  quota(matcher, target) {
    const left = matcher as Extract<ApprovalMatcher, { readonly kind: 'quota' }>;
    const right = target as Extract<ApprovalMatcher, { readonly kind: 'quota' }>;
    return left.resource === right.resource && right.max <= left.max;
  },
  /*
   * **同类相比不成立的一档**：`tool` 规则要比的是"哪个工具 + 哪个沙箱模式"，
   * 而这两样都不在 `target` 上。它由 `toolGrantApplies` 单独判（`matchesRule` 里那一支），
   * 走不到这里。摆一个恒假在这儿是为了让这张表保持穷举——少一个键编译不过，
   * 而那正是"新增了匹配器却忘了想清楚怎么比"的唯一拦截点。
   */
  tool() {
    return false;
  },
  'exact-call'(matcher, target) {
    const left = matcher as Extract<ApprovalMatcher, { readonly kind: 'exact-call' }>;
    const right = target as Extract<ApprovalMatcher, { readonly kind: 'exact-call' }>;
    return left.toolId === right.toolId && left.inputHash === right.inputHash;
  },
};

export function matchesApprovalTarget(matcher: ApprovalMatcher, target: ApprovalMatcher): boolean {
  if (matcher.kind !== target.kind) {
    return false;
  }
  return MATCHER_CHECKS[matcher.kind](matcher, target);
}

function matchingCommandRules(input: ApprovalPolicyInput): {
  denied?: ApprovalRule;
  allowed: ApprovalRule[];
} {
  const target = input.target;
  if (target.kind !== 'command') {
    return { allowed: [] };
  }
  const commands =
    input.command === undefined ? undefined : parseApprovalCommands(input.command, target.shell);
  const rules = input.rules.filter((rule) => {
    const matcher = rule.matcher;
    return (
      rule.enabled &&
      matcher.kind === 'command-pattern' &&
      validCommandPatterns(matcher.patterns) &&
      matcher.shell === target.shell &&
      normalizedPath(matcher.cwd) === normalizedPath(target.cwd) &&
      matcher.sandboxMode === target.sandboxMode
    );
  });
  const matches = (rule: ApprovalRule, command: string): boolean => {
    const matcher = rule.matcher;
    // 只折叠命令词。外部程序参数可能区分大小写，例如 git 的 -d 与 -D。
    const fold = (text: string) =>
      target.shell === 'powershell' ? text.replace(/^[^ ]+/u, (word) => word.toLowerCase()) : text;
    return (
      matcher.kind === 'command-pattern' &&
      matcher.patterns.some((pattern) => commandGlobMatches(fold(pattern), fold(command)))
    );
  };
  const denied = rules.find(
    (rule) =>
      rule.effect === 'deny' &&
      (commands === undefined || commands.some((command) => matches(rule, command))),
  );
  if (denied !== undefined) {
    return { denied, allowed: [] };
  }
  const covered = commands?.map((command) =>
    rules.find((rule) => rule.effect === 'allow' && matches(rule, command)),
  );
  const allowed =
    covered !== undefined && covered.every((rule) => rule !== undefined)
      ? [...new Set(covered as ApprovalRule[])]
      : [];
  return { allowed };
}

/**
 * 一条按工具给的规则，**这次调用算不算它管的**。
 *
 * ## 只对两类目标生效
 *
 * `command`（整条命令的哈希）与 `exact-call`（整份入参的摘要）——这两类的身份就是
 * "这一次调用"，下一次必然不匹配，用户因此永远点不完。其余几类（路径、网络、批量删除、
 * 配额）各自绑着一个**具体资源**，那是另一个问题：一条按工具给的放行不该盖过它们，
 * 否则用户为"别再问我 Write 了"点的一次头，会连"写到工作区外面"一起放行。
 *
 * ## 两样都要齐
 *
 * 缺工具名或缺沙箱模式就不匹配（**fail-closed**）。缺省一个模式等于替用户假定边界，
 * 而这一档的全部安全性正建在那个模式上：会话中途从只读换到完全访问是一次扩大，
 * 先前那次放行不跟着走。
 */
function toolGrantApplies(
  matcher: Extract<ApprovalMatcher, { readonly kind: 'tool' }>,
  input: ApprovalPolicyInput,
): boolean {
  if (input.target.kind !== 'command' && input.target.kind !== 'exact-call') {
    return false;
  }
  return (
    input.toolId !== undefined &&
    input.sandboxMode !== undefined &&
    matcher.toolId === input.toolId &&
    matcher.sandboxMode === input.sandboxMode
  );
}

function bareHost(host: string): string {
  return host.replace(/\.+$/u, '').toLocaleLowerCase('en-US');
}

/**
 * **网络拒绝规则按主机名匹配，含子域名，不看协议与端口。**
 *
 * 用户在安全中心「拒绝某个网站」时说的是一个站点：规则 `blocked.test` 应当同时挡住
 * `https://blocked.test`、`http://blocked.test:8080` 与 `a.blocked.test`。按协议 + 主机 + 端口
 * 精确比，换个端口或子域名就绕过去了。**只放宽拒绝**：允许规则仍按精确目标比（`MATCHER_CHECKS`），
 * 一次放行不顺带放行整个域名。
 */
function networkDenyMatches(
  matcher: Extract<ApprovalMatcher, { readonly kind: 'network' }>,
  target: ApprovalMatcher,
): boolean {
  if (target.kind !== 'network') {
    return false;
  }
  const rule = bareHost(matcher.host);
  const host = bareHost(target.host);
  return rule !== '' && (host === rule || host.endsWith(`.${rule}`));
}

function matchesRule(rule: ApprovalRule, input: ApprovalPolicyInput): boolean {
  if (rule.matcher.kind === 'tool') {
    return toolGrantApplies(rule.matcher, input);
  }
  if (rule.effect === 'deny' && rule.matcher.kind === 'network') {
    return networkDenyMatches(rule.matcher, input.target);
  }
  if (matchesApprovalTarget(rule.matcher, input.target)) {
    return true;
  }
  // 不扩大允许规则：递归读取与拒绝子路径相交时整体拒绝，用户可以缩小搜索起点。
  return (
    rule.effect === 'deny' &&
    input.searchesDescendants === true &&
    rule.matcher.kind === 'path' &&
    input.target.kind === 'path' &&
    pathMatcherMatches(input.target, rule.matcher)
  );
}

/**
 * **工具自己声明的一次只读网络取用**：工具安全声明带 `networkAccess: 'read'`、目标是
 * `network`（协议 + 主机 + 端口）、没有任何边界越界、且**有人值守，或本次运行的预批准带
 * `networkAccess: 'read'`**。标准模式下这一类不逐次询问。
 *
 * 判据落在**工具声明 + 目标形状**上，不落在插件身份上：core 不认识任何插件，「按插件放行」
 * 在这里没有可依据的字段（裁决见 `topos-prompt-hygiene-and-web-access` tasks 5.6）。
 *
 * - 没声明只读的 `network` 目标不走这一支，照常询问；
 * - 沙箱报出的出网越界同样落成 `network` 目标，但它带着越界（`boundaryRequired`），不走这一支；
 * - 无人值守时只有预批准带 `networkAccess: 'read'` 才走这一支，放行来源记 `task-preapproval`
 *   （openspec「按任务放开只读网络取用」design §1.3）；否则拒（`no-channel`），与其它外部副作用一样；
 * - 拒绝规则排在前面，按主机名（含子域名）加的拒绝照样生效；严格模式不受影响。
 */
function declaredNetworkRead(input: ApprovalPolicyInput): boolean {
  return (
    input.networkAccess === 'read' &&
    input.target.kind === 'network' &&
    input.boundaryRequired !== true &&
    (!input.unattended || input.unattendedNetworkRead === true)
  );
}

export function evaluateApprovalPolicy(input: ApprovalPolicyInput): ApprovalPolicyDecision {
  if (input.hardBlocked) {
    return {
      action: 'deny',
      source: 'hard-protection',
      mode: input.mode,
      modeSource: input.modeSource,
    };
  }
  const matchingRules = input.rules.filter((rule) => rule.enabled && matchesRule(rule, input));
  const commandRules = matchingCommandRules(input);
  const denied = matchingRules.find((rule) => rule.effect === 'deny') ?? commandRules.denied;
  if (denied !== undefined) {
    return {
      action: 'deny',
      source: 'deny-rule',
      matchedRuleId: denied.id,
      matchedRuleScope: denied.scope,
      mode: input.mode,
      modeSource: input.modeSource,
    };
  }
  if (input.userOnce === true) {
    return userOnceDecision(input, matchingRules);
  }
  const exactAllowed = matchingRules.find((rule) => rule.effect === 'allow');
  const allowed = exactAllowed ?? commandRules.allowed[0];
  if (allowed !== undefined) {
    return {
      action: 'allow',
      source: 'allow-rule',
      matchedRuleId: allowed.id,
      ...(exactAllowed === undefined
        ? { matchedRuleIds: commandRules.allowed.map((rule) => rule.id) }
        : {}),
      matchedRuleScope: allowed.scope,
      mode: input.mode,
      modeSource: input.modeSource,
    };
  }
  if (input.taskPreapproved) {
    return {
      action: 'allow',
      source: 'task-preapproval',
      mode: input.mode,
      modeSource: input.modeSource,
    };
  }
  return modeDecision(input);
}

/**
 * **只认人工当场的单次放行**：强制保护与拒绝规则已在前面裁决；允许规则、任务预批准、审批模式
 * 与完全访问一律不代放行。只读执行方申请越界直接拒（来源记模式策略），没人可问判 `no-channel`，
 * 其余一律询问。
 *
 * 带 `userSessionGrant` 时多一条：用户在本会话当场选过的会话级允许规则（精确匹配目标，不含命令模式
 * 与按工具的放行）命中即放行——那是同一个人对同一个目标、在同一条会话里已经做过的决定。
 */
function userOnceDecision(
  input: ApprovalPolicyInput,
  matchingRules: readonly ApprovalRule[],
): ApprovalPolicyDecision {
  const verdict = { mode: input.mode, modeSource: input.modeSource };
  if (input.sandboxMode === 'read-only') {
    return { action: 'deny', source: 'mode-policy', ...verdict };
  }
  const sessionGrant =
    input.userSessionGrant === true
      ? matchingRules.find(
          (rule) =>
            rule.effect === 'allow' && rule.scope === 'session' && rule.matcher.kind !== 'tool',
        )
      : undefined;
  if (sessionGrant !== undefined) {
    return {
      action: 'allow',
      source: 'allow-rule',
      matchedRuleId: sessionGrant.id,
      matchedRuleScope: 'session',
      ...verdict,
    };
  }
  if (input.unattended) {
    return { action: 'deny', source: 'no-channel', ...verdict };
  }
  return { action: 'prompt', source: 'mode-policy', ...verdict };
}

/** 规则与任务预批准都没裁决时，按审批模式裁决。 */
function modeDecision(input: ApprovalPolicyInput): ApprovalPolicyDecision {
  // 实际运行处于完全访问时覆盖标准/严格模式的人工询问；拒绝与强制保护已在前面裁决。
  if (input.sandboxMode === 'danger-full-access' || input.mode === 'autonomous') {
    return {
      action: 'allow',
      source: 'mode-policy',
      mode: input.mode,
      modeSource: input.modeSource,
    };
  }
  const exactFullAccessCommand =
    input.target.kind === 'command' && input.target.sandboxMode === 'danger-full-access';
  const strictSideEffect = input.mode === 'strict' && input.effect !== 'read';
  const standardSensitive =
    input.mode === 'standard' &&
    (input.boundaryRequired === true ||
      exactFullAccessCommand ||
      input.effect === 'destructive' ||
      (input.effect === 'external' && !declaredNetworkRead(input)));
  const requiresPrompt = strictSideEffect || standardSensitive;
  if (!requiresPrompt) {
    // 无人值守下真正让只读网络取用通过的是任务配置，审计要读得出这一点。
    const preapprovedRead =
      input.unattended && input.effect === 'external' && declaredNetworkRead(input);
    return {
      action: 'allow',
      source: preapprovedRead ? 'task-preapproval' : 'mode-policy',
      mode: input.mode,
      modeSource: input.modeSource,
    };
  }
  if (input.unattended) {
    return {
      action: 'deny',
      source: 'no-channel',
      mode: input.mode,
      modeSource: input.modeSource,
    };
  }
  return {
    action: 'prompt',
    source: 'mode-policy',
    mode: input.mode,
    modeSource: input.modeSource,
  };
}
