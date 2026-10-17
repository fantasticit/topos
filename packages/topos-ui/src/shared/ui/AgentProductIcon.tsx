import { useId } from 'react';

export type AgentProductProvider = 'claude' | 'codex' | 'gemini';

/**
 * **这一家有没有自己的品牌标志。**
 *
 * 受支持的运行时有四家（`LOCAL_AGENT_PROVIDERS`），有标志的只有三家——Antigravity CLI
 * 的标志本仓没有可分发的资源。**判据与词表分开**，因为"支持它"与"画得出它的标志"是
 * 两件事：拿另一家的标志去顶，用户会当场认错产品；而为了少写一个判断就把它挡在支持
 * 之外，代价更大。
 */
export function agentProductProviderOf(provider: string): AgentProductProvider | undefined {
  return provider === 'claude' || provider === 'codex' || provider === 'gemini'
    ? provider
    : undefined;
}

/**
 * Gemini 那份图形与 Agent 运行时配置页用的是**同一份资源**（`topos-app` 的
 * `provider-icons.ts`，来源与许可见 `public/licenses/agent-product-icons.txt`，
 * 随应用分发）。那边存的是 data URI，这边要的是能跟着主题走的内联 SVG，因此形状照抄、
 * 不另找一份——两份不同来源的品牌图会在同一个界面上并排出现，而没有人说得清为什么。
 *
 * **渐变的 id 必须按实例去重**：原始 SVG 里写死的那三个 id 在同一页出现两次就会互相
 * 覆盖，第二个实例拿到的是第一个的渐变。Codex 那一档为同一件事已经在用 `useId`。
 */

export function AgentProductIcon(props: { readonly provider: AgentProductProvider }) {
  const gradientId = `agent-codex-${useId().replaceAll(':', '')}`;
  if (props.provider === 'claude') {
    return (
      <svg
        viewBox="0 0 24 24"
        width="20"
        height="20"
        aria-hidden="true"
        data-agent-product-icon="claude"
      >
        <path
          clipRule="evenodd"
          d="M20.998 10.949H24v3.102h-3v3.028h-1.487V20H18v-2.921h-1.487V20H15v-2.921H9V20H7.488v-2.921H6V20H4.487v-2.921H3V14.05H0V10.95h3V5h17.998v5.949zM6 10.949h1.488V8.102H6v2.847zm10.51 0H18V8.102h-1.49v2.847z"
          fill="#D97757"
          fillRule="evenodd"
        />
      </svg>
    );
  }
  if (props.provider === 'gemini') {
    return <GeminiIcon />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      data-agent-product-icon="codex"
    >
      <path
        d="M19.503 0H4.496A4.496 4.496 0 000 4.496v15.007A4.496 4.496 0 004.496 24h15.007A4.496 4.496 0 0024 19.503V4.496A4.496 4.496 0 0019.503 0z"
        fill="#fff"
      />
      <path
        d="M9.064 3.344a4.578 4.578 0 012.285-.312c1 .115 1.891.54 2.673 1.275.01.01.024.017.037.021a.09.09 0 00.043 0 4.55 4.55 0 013.046.275l.047.022.116.057a4.581 4.581 0 012.188 2.399c.209.51.313 1.041.315 1.595a4.24 4.24 0 01-.134 1.223.123.123 0 00.03.115c.594.607.988 1.33 1.183 2.17.289 1.425-.007 2.71-.887 3.854l-.136.166a4.548 4.548 0 01-2.201 1.388.123.123 0 00-.081.076c-.191.551-.383 1.023-.74 1.494-.9 1.187-2.222 1.846-3.711 1.838-1.187-.006-2.239-.44-3.157-1.302a.107.107 0 00-.105-.024c-.388.125-.78.143-1.204.138a4.441 4.441 0 01-1.945-.466 4.544 4.544 0 01-1.61-1.335c-.152-.202-.303-.392-.414-.617a5.81 5.81 0 01-.37-.961 4.582 4.582 0 01-.014-2.298.124.124 0 00.006-.056.085.085 0 00-.027-.048 4.467 4.467 0 01-1.034-1.651 3.896 3.896 0 01-.251-1.192 5.189 5.189 0 01.141-1.6c.337-1.112.982-1.985 1.933-2.618.212-.141.413-.251.601-.33.215-.089.43-.164.646-.227a.098.098 0 00.065-.066 4.51 4.51 0 01.829-1.615 4.535 4.535 0 011.837-1.388zm3.482 10.565a.637.637 0 000 1.272h3.636a.637.637 0 100-1.272h-3.636zM8.462 9.23a.637.637 0 00-1.106.631l1.272 2.224-1.266 2.136a.636.636 0 101.095.649l1.454-2.455a.636.636 0 00.005-.64L8.462 9.23z"
        fill={`url(#${gradientId})`}
      />
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={gradientId}
          x1="12"
          x2="12"
          y1="3"
          y2="21"
        >
          <stop stopColor="#B1A7FF" />
          <stop offset=".5" stopColor="#7A9DFF" />
          <stop offset="1" stopColor="#3941FF" />
        </linearGradient>
      </defs>
    </svg>
  );
}

const GEMINI_PATH =
  'M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z';

/** 三层渐变叠在同一个形状上，与原始资源逐点一致；只有渐变的 id 按实例重编。 */
const GEMINI_GRADIENTS = [
  { color: '#08B962', x1: '7', x2: '11', y1: '15.5', y2: '12', offset: '1' },
  { color: '#F94543', x1: '8', x2: '11.5', y1: '5.5', y2: '11', offset: '1' },
  { color: '#FABC12', x1: '3.5', x2: '17.5', y1: '13.5', y2: '12', offset: '.46' },
] as const;

function GeminiIcon() {
  const scope = `agent-gemini-${useId().replaceAll(':', '')}`;
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      aria-hidden="true"
      data-agent-product-icon="gemini"
    >
      <path d={GEMINI_PATH} fill="#3186FF" />
      {GEMINI_GRADIENTS.map((gradient, index) => (
        <path d={GEMINI_PATH} fill={`url(#${scope}-${String(index)})`} key={gradient.color} />
      ))}
      <defs>
        {GEMINI_GRADIENTS.map((gradient, index) => (
          <linearGradient
            gradientUnits="userSpaceOnUse"
            id={`${scope}-${String(index)}`}
            key={gradient.color}
            x1={gradient.x1}
            x2={gradient.x2}
            y1={gradient.y1}
            y2={gradient.y2}
          >
            <stop stopColor={gradient.color} />
            <stop offset={gradient.offset} stopColor={gradient.color} stopOpacity="0" />
          </linearGradient>
        ))}
      </defs>
    </svg>
  );
}
