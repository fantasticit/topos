/**
 * 敏感提交的两层判定（判据见 `sensitive.ts` 的 `submitRiskOf`）：
 *
 * 1. 快照时预判：对本份快照里可能是提交入口的编号逐个取提交事实，得出「编号 → 密码或银行卡」
 *    的表，随快照交给工具层；工具层的安全声明是同步的，只能查这张表。为了不让每份快照多出
 *    上百次页面往返，先做一次页面级探测，页面上没有密码或银行卡字段就整步跳过。
 * 2. 执行前复核：快照到动作之间页面可能变了（脚本加了密码框、自动填充）。点击或回车之前现取
 *    一次；现判为敏感而这次没有按敏感放行的，拒绝执行，要模型重新快照，下一次就会按敏感审批。
 *
 * 判不出来（取事实失败、元素不在）一律按敏感：宁可多问。
 */
import type { DriverPage } from './driver.js';
import { BrowserKernelError } from './errors.js';
import { encodeRef, type RefGeneration } from './refs.js';
import {
  hasSubmitSensitiveField,
  isSubmitCandidate,
  submitGestureOf,
  submitRiskOf,
} from './sensitive.js';
import { lineRefOf, roleOf } from './snapshot-text.js';
import type { BrowserAction, SubmitRisk } from './types.js';

/** 原始快照文本里可能是提交入口的编号及其角色。 */
export function submitRolesOf(rawText: string): Map<string, string> {
  const roles = new Map<string, string>();
  for (const line of rawText.split('\n')) {
    const rawRef = lineRefOf(line);
    const role = roleOf(line);
    if (rawRef !== undefined && isSubmitCandidate(role)) {
      roles.set(rawRef, role);
    }
  }
  return roles;
}

async function riskAt(
  page: DriverPage,
  rawRef: string,
  role: string,
  timeoutMs: number,
): Promise<SubmitRisk> {
  const facts = await page
    .locator(rawRef)
    .submitFacts(timeoutMs)
    .catch(() => undefined);
  return facts === undefined
    ? submitRiskOf(role, 'unknown', 'unknown')
    : submitRiskOf(role, facts.form, facts.loose);
}

/** 页面级探测：页面上有没有密码或银行卡字段。探测失败按有。 */
function pageHasSensitiveField(page: DriverPage, timeoutMs: number): Promise<boolean> {
  return page.fieldFacts(timeoutMs).then(hasSubmitSensitiveField, () => true);
}

/** 快照时的预判表，键是对外编号。页面级探测失败时不跳过，逐个去取。 */
export async function submitRisksOf(
  page: DriverPage,
  seq: number,
  roles: ReadonlyMap<string, string>,
  timeoutMs: number,
): Promise<Record<string, SubmitRisk>> {
  const risks: Record<string, SubmitRisk> = {};
  if (roles.size === 0 || !(await pageHasSensitiveField(page, timeoutMs))) {
    return risks;
  }
  for (const [rawRef, role] of roles) {
    const risk = await riskAt(page, rawRef, role, timeoutMs);
    if (risk.click !== undefined || risk.enter !== undefined) {
      risks[encodeRef(seq, rawRef)] = risk;
    }
  }
  return risks;
}

/**
 * 执行前复核：这次动作现判为敏感提交、而调用方没有按敏感放行，就拒绝。同样先做页面级探测：
 * 页面上没有敏感字段时不去取元素的事实，元素已不在的普通页面照常报动作超时。
 */
export async function refuseUnconfirmedSubmit(
  page: DriverPage,
  generation: RefGeneration | undefined,
  rawRef: string,
  action: BrowserAction,
  confirmed: boolean,
  timeoutMs: number,
): Promise<void> {
  const gesture = submitGestureOf(action);
  const role = generation?.submitRoles.get(rawRef);
  if (gesture === undefined || role === undefined || confirmed) {
    return;
  }
  if (!(await pageHasSensitiveField(page, timeoutMs))) {
    return;
  }
  const reason = (await riskAt(page, rawRef, role, timeoutMs))[gesture];
  if (reason !== undefined) {
    throw new BrowserKernelError('BROWSER_SUBMIT_UNCONFIRMED', reason);
  }
}
