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
  /** 仅用于当前裁决的冻结命令，不写入会话匹配目标。 */
  readonly command?: string | undefined;
  readonly searchesDescendants?: boolean | undefined;
  readonly rules: readonly ApprovalRule[];
  readonly unattended: boolean;
  readonly hardBlocked: boolean;
  readonly taskPreapproved: boolean;
  /** 边界守卫或工具安全声明已把本次调用标为敏感。 */
  readonly boundaryRequired?: boolean | undefined;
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

function matchesRule(rule: ApprovalRule, input: ApprovalPolicyInput): boolean {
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
  if (input.mode === 'autonomous') {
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
      input.effect === 'external');
  const requiresPrompt = strictSideEffect || standardSensitive;
  if (!requiresPrompt) {
    return {
      action: 'allow',
      source: 'mode-policy',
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
