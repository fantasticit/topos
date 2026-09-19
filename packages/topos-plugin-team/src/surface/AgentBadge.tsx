import { Cloud, Robot, Sparkle, Terminal } from '@phosphor-icons/react';
import { AgentAvatar } from '@topos/ui/agent.js';
import type { LocalAgentProvider } from '../agent-profile.js';

import {
  agentProductProviderOf,
  AgentProductIcon,
  type AgentProductProvider,
} from './AgentProductIcon.js';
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
  return Robot;
}

/**
 * **本机命令行那几家一律用自己的品牌标志。**
 *
 * 它们是真实存在的产品，用户按标志认它们，比按首字母缩写（`CL` / `CO`）或一枚通用的
 * 终端图标快得多——后两种在一列里还彼此长得一样，图标于是不承担任何区分。
 *
 * **不垫 tone 底色**：品牌标志自带颜色，再垫一层语义色就是两层色抢同一处。这与输入框
 * `@` 菜单里那张执行 Agent 表、以及外部 Agent 配置页是同一条规矩。
 *
 * **槽用的是 `.agentBadge` 本身，品牌那份差异挂在 `data-face` 上。**
 *
 * 它此前是一个自成一格的 `.brandFace` 类，尺寸抄了 `.agentBadge` 一遍。抄得对的那一刻
 * 是对的，但槽的尺寸不是只写在一处——头像成堆出现的地方还会把它改小、给它一圈与卡片
 * 同色的分隔环：`.memberDots .agentBadge` 把槽压到 27px，`.teamAvatars .agentBadge`
 * 补一圈 2px 的环。两条都按 `.agentBadge` 选，于是品牌那一枚一条都没吃到——实测
 * 群聊头顶那一排里它是 34px 的裸槽，邻居是 27px 带环的槽，差 7px 且不参与相互压叠。
 *
 * 判据是：**槽属于"一位 agent 的脸"这件事，不属于"这张脸是不是品牌标志"。** 同一个类
 * 只能有一个，后来的人再加一处堆叠上下文时也不会漏掉品牌那一支——漏不掉，因为没有
 * 第二个类可漏。
 */
function BrandFace(props: { readonly provider: AgentProductProvider }) {
  return (
    <span className={styles.agentBadge} data-face="brand" aria-hidden="true">
      <AgentProductIcon provider={props.provider} />
    </span>
  );
}

/**
 * 这一位画不画得出品牌标志。
 *
 * **受支持的运行时有四家，有标志的只有三家**：Antigravity CLI 的标志本仓没有可分发的
 * 资源。没有标志的那一家落回下面那枚按名字取色的槽——那本来就是"没有公认的脸"时的
 * 形态，而不是一处缺陷。拿别家的标志去顶才是缺陷：用户会当场认错产品。
 */
function brandOf(provider: LocalAgentProvider | undefined): AgentProductProvider | undefined {
  return provider === undefined ? undefined : agentProductProviderOf(provider);
}

export function AgentBadge(props: {
  readonly name: string;
  readonly runtime?: string | undefined;
  readonly icon?: boolean | undefined;
  readonly provider?: LocalAgentProvider | undefined;
}) {
  const tone = toneOf(props.name, props.runtime);
  const brand = brandOf(props.provider);
  if (brand !== undefined) {
    return <BrandFace provider={brand} />;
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
      {tone === 'lead' ? <Sparkle size={15} /> : initialsOf(props.name)}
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
  const brand = brandOf(props.provider);
  if (brand !== undefined) {
    return <BrandFace provider={brand} />;
  }
  return (
    <span className={styles.agentBadge} data-tone={toneOf(props.name, props.runtime)} aria-hidden>
      <AgentAvatar agent={props.id} icon="bot" fill />
    </span>
  );
}
