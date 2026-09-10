import { Bot, Cloud, Sparkles, Terminal } from 'lucide-react';
import { AgentAvatar } from '@topos/ui/agent.js';
import type { LocalAgentProvider } from '../agent-profile.js';

import { AgentProductIcon } from './AgentProductIcon.js';
import styles from './collaboration-pane.module.css';

export type AgentTone = 'lead' | 'claude' | 'codex' | 'remote' | 'default';

export function initialsOf(name: string): string {
  const latin = name.match(/[A-Za-z0-9]/g)?.join('') ?? '';
  if (latin.length >= 2) {
    return latin.slice(0, 2).toUpperCase();
  }
  return name.slice(0, 1).toUpperCase();
}

export function toneOf(name: string, runtime?: string): AgentTone {
  const lower = name.toLowerCase();
  if (runtime === 'topos' || lower.includes('协调')) {
    return 'lead';
  }
  if (lower.includes('claude')) {
    return 'claude';
  }
  if (lower.includes('codex')) {
    return 'codex';
  }
  if (runtime === 'a2a') {
    return 'remote';
  }
  return 'default';
}

function runtimeIconOf(runtime?: string) {
  if (runtime === 'a2a') {
    return Cloud;
  }
  if (runtime === 'local-cli') {
    return Terminal;
  }
  return Bot;
}

/**
 * **本机命令行那几家一律用自己的品牌标志。**
 *
 * 它们是真实存在的产品，用户按标志认它们，比按首字母缩写（`CL` / `CO`）或一枚通用的
 * 终端图标快得多——后两种在一列里还彼此长得一样，图标于是不承担任何区分。
 *
 * **裸槽，不垫 tone 底色**：品牌标志自带颜色，再垫一层就是两层色抢同一处。这与输入框
 * `@` 菜单里那张执行 Agent 表、以及外部 Agent 配置页是同一条规矩。
 */
function BrandFace(props: { readonly provider: LocalAgentProvider }) {
  return (
    <span className={styles.brandFace} aria-hidden="true">
      <AgentProductIcon provider={props.provider} />
    </span>
  );
}

export function AgentBadge(props: {
  readonly name: string;
  readonly runtime?: string | undefined;
  readonly icon?: boolean | undefined;
  readonly provider?: LocalAgentProvider | undefined;
}) {
  const tone = toneOf(props.name, props.runtime);
  if (props.provider !== undefined) {
    return <BrandFace provider={props.provider} />;
  }
  if (props.icon) {
    const Icon = runtimeIconOf(props.runtime);
    return (
      <span className={styles.runtimeIcon} data-tone={tone} aria-hidden="true">
        <Icon size={15} />
      </span>
    );
  }
  return (
    <span className={styles.agentBadge} data-tone={tone} aria-hidden="true">
      {tone === 'lead' ? <Sparkles size={15} /> : initialsOf(props.name)}
    </span>
  );
}

export function AgentFace(props: {
  readonly id: string;
  readonly name: string;
  readonly runtime?: string | undefined;
  readonly provider?: LocalAgentProvider | undefined;
}) {
  /*
   * **品牌标志优先，不是 fallback。**
   *
   * 从前它挂在 `AgentAvatar` 的 `fallback` 上，而头像是按标识确定性生成的、**永远存在**
   * ——于是那一枚品牌标志一次都轮不到。屏幕上的结果是：一位跑本机 Claude Code 的 Agent
   * 顶着一张与它毫无关系的生成头像，而同一个产品在配置页、在 `@` 菜单里都是自己的标志。
   *
   * 生成头像是给**没有品牌**的那些角色用的（用户自建的专家、内置协调者）：它们本来就
   * 没有一张公认的脸，一张稳定的生成头像比一枚通用图标好认。
   */
  if (props.provider !== undefined) {
    return <BrandFace provider={props.provider} />;
  }
  return (
    <span className={styles.agentBadge} data-tone={toneOf(props.name, props.runtime)} aria-hidden>
      <AgentAvatar agent={props.id} icon="bot" fill />
    </span>
  );
}
