import type { DocStore } from '../store/types.js';
import { validCommandPatterns } from './command-pattern.js';
import { resolveRealPath, type PathResolver } from '../scope/paths.js';
import { ACCESS_MODES, QUOTA_RESOURCES, type ApprovalMatcher } from '../protocol/requests.js';
import {
  APPROVAL_MODES,
  type ApprovalMode,
  type ApprovalRule,
  type ApprovalSettingsDocument,
  type EffectiveApprovalSettings,
} from '../protocol/security.js';

export type { ApprovalSettingsDocument, EffectiveApprovalSettings } from '../protocol/security.js';

const RULES_PREFIX = 'rules';
const SETTINGS_KEY = 'settings.json';
const SHA_256 = /^[a-f0-9]{64}$/iu;

export interface PersistableApprovalOptions {
  readonly allowHighRiskPersistentGrants: boolean;
  readonly runtimeCriticalRoots: readonly string[];
}

/** 两个组合根共用的规则规范化；不让桌面与 CLI 各算一份边界。 */
export function normalizeApprovalMatcher(
  matcher: ApprovalMatcher,
  resolver: PathResolver,
): ApprovalMatcher {
  if (matcher.kind === 'path' || matcher.kind === 'bulk-delete') {
    return { ...matcher, root: resolveRealPath(matcher.root, resolver) };
  }
  if (matcher.kind === 'command' || matcher.kind === 'command-pattern') {
    return { ...matcher, cwd: resolveRealPath(matcher.cwd, resolver) };
  }
  if (matcher.kind === 'network') {
    return {
      ...matcher,
      protocol: matcher.protocol.replace(/:$/u, '').toLocaleLowerCase('en-US'),
      host: matcher.host.replace(/\.$/u, '').toLocaleLowerCase('en-US'),
    };
  }
  return matcher;
}

function normalizedRoot(value: string): string {
  const slashed = value.replaceAll('\\', '/').replace(/\/{2,}/gu, '/');
  const normalized = slashed.length > 1 ? slashed.replace(/\/+$/u, '') : slashed;
  return /^[A-Za-z]:/u.test(normalized) ? normalized.toLocaleLowerCase('en-US') : normalized;
}

function rootsOverlap(left: string, right: string): boolean {
  const a = normalizedRoot(left);
  const b = normalizedRoot(right);
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function isFilesystemRoot(value: string): boolean {
  const root = normalizedRoot(value);
  return root === '/' || /^[a-z]:$/u.test(root);
}

function pathRootOf(rule: ApprovalRule): string | undefined {
  return rule.matcher.kind === 'path' || rule.matcher.kind === 'bulk-delete'
    ? rule.matcher.root
    : undefined;
}

function assertSafePersistentRoot(rule: ApprovalRule, options: PersistableApprovalOptions): void {
  const pathRoot = pathRootOf(rule);
  if (pathRoot !== undefined && isFilesystemRoot(pathRoot)) {
    throw new TypeError('不能为文件系统根目录创建长期审批规则。');
  }
  if (
    pathRoot !== undefined &&
    options.runtimeCriticalRoots.some((critical) => rootsOverlap(pathRoot, critical))
  ) {
    throw new TypeError('不能为 Topos 配置、凭据、会话日志或其他运行时关键数据创建长期规则。');
  }
}

/**
 * **按工具授权做成长期规则，要先开高风险长期授权那个开关。**
 *
 * 它是所有匹配器里最宽的一档（整个工具，不看入参）。S18 引入它时限死在会话作用域，
 * 理由是"一条这么宽的规则不该活过这次会话"；用户明确要求它能持久（"不能让用户不停
 * 审批"），于是那条限制换成了这道闸——与批量删除、配额、完全访问同一道。
 *
 * **代价换成三样可复核的东西**（UX-23）：绑当前沙箱模式、需要显式开启这个开关、
 * 进「授权规则」列表可停用可撤销。它挡不住的仍然挡不住：拒绝规则、内核拦截与沙箱边界
 * 一条都不受它影响。
 *
 * 会话级不受这个开关管：它随任务一起消失，本来就没有"长期"可言——除非沙箱模式是
 * 完全访问，那里没有边界兜底，"放开整个工具"哪怕只活一次任务也等于"随便"。
 */
function assertHighRiskEnabled(rule: ApprovalRule, options: PersistableApprovalOptions): void {
  const matcher = rule.matcher;
  const highRisk =
    matcher.kind === 'bulk-delete' ||
    matcher.kind === 'quota' ||
    /*
     * 按工具授权有两种情形要过这道闸，**取并集**：
     *
     *  - **长期的**（非会话级）。
     *  - **完全访问下的**（任何作用域）。
     */
    (matcher.kind === 'tool' &&
      (rule.scope !== 'session' || matcher.sandboxMode === 'danger-full-access'));
  if (rule.effect === 'allow' && highRisk && !options.allowHighRiskPersistentGrants) {
    throw new TypeError(
      '高风险长期授权尚未启用：批量删除、配额越界与「放开整个工具」只能单次或本次任务内批准。' +
        '需要长期生效的话，先在安全中心开启高风险长期授权。',
    );
  }
}

function assertBoundedMatcher(rule: ApprovalRule): void {
  const matcher = rule.matcher;
  if (matcher.kind === 'bulk-delete' && matcher.maxCount <= 0) {
    throw new TypeError('批量删除的长期授权必须包含大于零的数量上限。');
  }
  if (matcher.kind === 'quota' && (!Number.isFinite(matcher.max) || matcher.max <= 0)) {
    throw new TypeError('配额长期授权必须包含有限且大于零的批准上限。');
  }
  if (matcher.kind === 'network' && (matcher.host === '' || matcher.host === '*')) {
    throw new TypeError('网络长期授权必须绑定一个明确的主机。');
  }
  if (matcher.kind === 'command' && !SHA_256.test(matcher.commandHash)) {
    throw new TypeError('Shell 精确规则必须使用完整命令的 SHA-256 指纹。');
  }
}

function requiredText(value: unknown, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new TypeError(`${label} 必须是非空字符串。`);
  }
  return value;
}

function sha256(value: unknown, label: string): void {
  if (typeof value !== 'string' || !SHA_256.test(value)) {
    throw new TypeError(`${label} 必须是完整的 SHA-256 指纹。`);
  }
}

function matcherRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('审批规则的匹配器必须是结构化对象。');
  }
  return value as Record<string, unknown>;
}

function assertApprovalMatcher(value: unknown): asserts value is ApprovalMatcher {
  const matcher = matcherRecord(value);
  const kind = matcher['kind'];
  if (kind === 'path') {
    requiredText(matcher['root'], '文件规则根目录');
    if (!(ACCESS_MODES as readonly unknown[]).includes(matcher['access'])) {
      throw new TypeError('文件规则必须声明读取或写入类型。');
    }
    return;
  }
  if (kind === 'command' || kind === 'command-pattern') {
    if (matcher['shell'] !== 'bash' && matcher['shell'] !== 'powershell') {
      throw new TypeError('Shell 规则必须绑定 Bash 或 PowerShell。');
    }
    requiredText(matcher['cwd'], 'Shell 规则工作目录');
    if (
      !['read-only', 'workspace-write', 'danger-full-access'].includes(
        String(matcher['sandboxMode']),
      )
    ) {
      throw new TypeError('Shell 规则必须绑定有效沙箱模式。');
    }
    if (kind === 'command') {
      sha256(matcher['commandHash'], 'Shell 精确命令');
    } else if (!validCommandPatterns(matcher['patterns'])) {
      throw new TypeError(
        '命令模式须绑定明确命令词，使用 * 或 ? 通配；不允许全局通配、复合命令或正则。',
      );
    }
    return;
  }
  if (kind === 'network') {
    requiredText(matcher['protocol'], '网络协议');
    requiredText(matcher['host'], '网络主机');
    const port = matcher['port'];
    if (!Number.isInteger(port) || Number(port) < 0 || Number(port) > 65_535) {
      throw new TypeError('网络规则端口必须是 0 至 65535 之间的整数。');
    }
    return;
  }
  assertRemainingMatcher(kind, matcher);
}

function assertRemainingMatcher(kind: unknown, matcher: Record<string, unknown>): void {
  if (kind === 'external-tool') {
    requiredText(matcher['provider'], '外部工具提供方');
    if (matcher['service'] === undefined && matcher['tool'] === undefined) {
      throw new TypeError('外部工具规则必须绑定单个工具或整项服务。');
    }
    if (matcher['service'] !== undefined) {
      requiredText(matcher['service'], '外部服务');
    }
    if (matcher['tool'] !== undefined) {
      requiredText(matcher['tool'], '外部工具');
    }
    sha256(matcher['configDigest'], '外部服务配置摘要');
    return;
  }
  if (kind === 'bulk-delete') {
    requiredText(matcher['root'], '批量删除根目录');
    if (!Number.isInteger(matcher['maxCount']) || Number(matcher['maxCount']) <= 0) {
      throw new TypeError('批量删除的最大数量必须是正整数。');
    }
    return;
  }
  if (kind === 'quota') {
    if (!(QUOTA_RESOURCES as readonly unknown[]).includes(matcher['resource'])) {
      throw new TypeError('配额规则必须绑定已知资源类型。');
    }
    if (
      typeof matcher['max'] !== 'number' ||
      !Number.isFinite(matcher['max']) ||
      matcher['max'] <= 0
    ) {
      throw new TypeError('配额规则必须包含有限且大于零的上限。');
    }
    return;
  }
  if (kind === 'exact-call') {
    requiredText(matcher['toolId'], '未知工具标识');
    sha256(matcher['inputHash'], '完整入参');
    return;
  }
  if (kind === 'tool') {
    requiredText(matcher['toolId'], '工具标识');
    if (
      !['read-only', 'workspace-write', 'danger-full-access'].includes(
        String(matcher['sandboxMode']),
      )
    ) {
      throw new TypeError('按工具授权必须绑定有效沙箱模式。');
    }
    return;
  }
  throw new TypeError(`审批规则包含未知的结构化匹配器：${JSON.stringify(kind)}。`);
}

export function assertPersistableApprovalRule(
  rule: ApprovalRule,
  options: PersistableApprovalOptions,
): void {
  assertApprovalMatcher(rule.matcher);
  assertSafePersistentRoot(rule, options);
  assertHighRiskEnabled(rule, options);
  assertBoundedMatcher(rule);
}

function approvalModeOf(value: unknown): ApprovalMode | undefined {
  return APPROVAL_MODES.find((mode) => mode === value);
}

async function readSettings(docs: DocStore): Promise<ApprovalSettingsDocument> {
  const raw = await docs.read(SETTINGS_KEY);
  if (raw === null) {
    return {};
  }
  const value = JSON.parse(raw) as Record<string, unknown>;
  const mode = approvalModeOf(value['mode']);
  const highRisk = value['allowHighRiskPersistentGrants'];
  const retention = value['auditRetentionDays'];
  return {
    ...(mode === undefined ? {} : { mode }),
    ...(typeof highRisk === 'boolean' ? { allowHighRiskPersistentGrants: highRisk } : {}),
    ...(Number.isInteger(retention) && Number(retention) > 0
      ? { auditRetentionDays: Number(retention) }
      : {}),
  };
}

export async function writeApprovalSettings(
  docs: DocStore,
  settings: ApprovalSettingsDocument,
  beforeCommit?: (
    before: ApprovalSettingsDocument,
    after: ApprovalSettingsDocument,
  ) => Promise<void>,
): Promise<void> {
  const update = async (): Promise<void> => {
    const current = await readSettings(docs);
    const updated = { ...current, ...settings };
    await beforeCommit?.(current, updated);
    await docs.write(SETTINGS_KEY, JSON.stringify(updated));
  };
  await (docs.runExclusive === undefined ? update() : docs.runExclusive(SETTINGS_KEY, update));
}

export async function readEffectiveApprovalSettings(
  userDocs: DocStore,
  workspaceDocs?: DocStore | undefined,
): Promise<EffectiveApprovalSettings> {
  const user = await readSettings(userDocs);
  const workspace = workspaceDocs === undefined ? {} : await readSettings(workspaceDocs);
  const mode = workspace.mode ?? user.mode ?? 'standard';
  return {
    mode,
    modeSource: workspace.mode === undefined ? 'user-default' : 'workspace-override',
    allowHighRiskPersistentGrants: user.allowHighRiskPersistentGrants ?? false,
    auditRetentionDays: user.auditRetentionDays ?? 90,
  };
}

function keyOf(ruleId: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(ruleId)) {
    throw new TypeError(`审批规则标识非法：${JSON.stringify(ruleId)}。`);
  }
  return `${RULES_PREFIX}/${ruleId}.json`;
}

function parseRule(raw: string, key: string): ApprovalRule {
  const value = JSON.parse(raw) as Partial<ApprovalRule>;
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof value.id !== 'string' ||
    value.matcher === undefined ||
    (value.effect !== 'allow' && value.effect !== 'deny') ||
    (value.scope !== 'user' && value.scope !== 'workspace' && value.scope !== 'session') ||
    typeof value.enabled !== 'boolean' ||
    typeof value.createdAt !== 'string'
  ) {
    throw new TypeError(`审批规则文档 ${key} 已损坏，无法安全读取。`);
  }
  assertApprovalMatcher(value.matcher);
  return value as ApprovalRule;
}

export interface ApprovalRuleStore {
  list(): Promise<readonly ApprovalRule[]>;
  save(rule: ApprovalRule): Promise<void>;
  delete(ruleId: string): Promise<boolean>;
  setEnabled(ruleId: string, enabled: boolean): Promise<ApprovalRule>;
  recordHit(ruleId: string, at?: string): Promise<ApprovalRule>;
  /** 先记迁移事实再导入；撤销规则不删除该事实，失败时也不自动扩大授权。 */
  migrate(rule: ApprovalRule): Promise<boolean>;
}

export function createApprovalRuleStore(
  docs: DocStore,
  beforeCommit?: (
    before: ApprovalRule | undefined,
    after: ApprovalRule | undefined,
  ) => Promise<void>,
): ApprovalRuleStore {
  return {
    async migrate(rule) {
      const ruleKey = keyOf(rule.id);
      const marker = `migrations/${rule.id}.json`;
      const migrate = async (): Promise<boolean> => {
        if ((await docs.read(marker)) !== null) {
          return false;
        }
        await docs.write(marker, JSON.stringify({ ruleId: rule.id }));
        const importRule = async (): Promise<boolean> => {
          if ((await docs.read(ruleKey)) !== null) {
            return false;
          }
          await beforeCommit?.(undefined, rule);
          await docs.write(ruleKey, JSON.stringify(rule));
          return true;
        };
        return docs.runExclusive === undefined
          ? importRule()
          : docs.runExclusive(ruleKey, importRule);
      };
      return docs.runExclusive === undefined ? migrate() : docs.runExclusive(marker, migrate);
    },
    async list() {
      const keys = await docs.list(RULES_PREFIX);
      const rules = await Promise.all(
        keys.map(async (key) => {
          const raw = await docs.read(key);
          if (raw === null) {
            throw new TypeError(`审批规则文档 ${key} 在枚举后消失，已停止读取。`);
          }
          return parseRule(raw, key);
        }),
      );
      return rules;
    },
    async save(rule) {
      const key = keyOf(rule.id);
      const save = async () => {
        const raw = await docs.read(key);
        await beforeCommit?.(raw === null ? undefined : parseRule(raw, key), rule);
        await docs.write(key, JSON.stringify(rule));
      };
      await (docs.runExclusive === undefined ? save() : docs.runExclusive(key, save));
    },
    delete(ruleId) {
      const key = keyOf(ruleId);
      const remove = async () => {
        const raw = await docs.read(key);
        if (raw === null) {
          return false;
        }
        await beforeCommit?.(parseRule(raw, key), undefined);
        return docs.delete(key);
      };
      return docs.runExclusive === undefined ? remove() : docs.runExclusive(key, remove);
    },
    async setEnabled(ruleId, enabled) {
      const key = keyOf(ruleId);
      const update = async (): Promise<ApprovalRule> => {
        const raw = await docs.read(key);
        if (raw === null) {
          throw new TypeError(`审批规则 ${ruleId} 不存在，无法变更启用状态。`);
        }
        const current = parseRule(raw, key);
        const rule = { ...current, enabled };
        await beforeCommit?.(current, rule);
        await docs.write(key, JSON.stringify(rule));
        return rule;
      };
      return docs.runExclusive === undefined ? update() : docs.runExclusive(key, update);
    },
    async recordHit(ruleId, at = new Date().toISOString()) {
      const key = keyOf(ruleId);
      const update = async (): Promise<ApprovalRule> => {
        const raw = await docs.read(key);
        if (raw === null) {
          throw new TypeError(`审批规则 ${ruleId} 不存在，无法更新命中统计。`);
        }
        const current = parseRule(raw, key);
        const rule = {
          ...current,
          lastMatchedAt: at,
          matchCount: (current.matchCount ?? 0) + 1,
        };
        await docs.write(key, JSON.stringify(rule));
        return rule;
      };
      return docs.runExclusive === undefined ? update() : docs.runExclusive(key, update);
    },
  };
}
