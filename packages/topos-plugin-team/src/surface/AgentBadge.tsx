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

export function AgentBadge(props: {
  readonly name: string;
  readonly runtime?: string | undefined;
  readonly icon?: boolean | undefined;
}) {
  const tone = toneOf(props.name, props.runtime);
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
  return (
    <span className={styles.agentBadge} data-tone={toneOf(props.name, props.runtime)} aria-hidden>
      <AgentAvatar
        agent={props.id}
        icon="bot"
        fill
        fallback={
          props.provider === undefined ? undefined : <AgentProductIcon provider={props.provider} />
        }
      />
    </span>
  );
}
