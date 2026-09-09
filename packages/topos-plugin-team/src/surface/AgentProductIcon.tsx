import type { LocalAgentProvider } from '../agent-profile.js';

export function AgentProductIcon(props: { readonly provider: LocalAgentProvider }) {
  if (props.provider === 'claude-code') {
    return (
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        aria-hidden="true"
        data-agent-product-icon="claude-code"
      >
        <path d="M12 2.5v19M3.8 7.2l16.4 9.6M3.8 16.8l16.4-9.6M2.5 12h19" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
      data-agent-product-icon="codex"
    >
      <circle cx="12" cy="6.4" r="4.4" />
      <circle cx="16.8" cy="14.7" r="4.4" />
      <circle cx="7.2" cy="14.7" r="4.4" />
    </svg>
  );
}
