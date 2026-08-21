import type { ReactNode } from 'react';

/**
 * macOS Liquid Glass 的 SVG 折射滤镜 + 四层壳。
 *
 * 层法来自 lucasromerodb/liquid-glass-effect-macos：effect / tint / shine / 内容。
 * 必须是真实 DOM，不能用伪元素——`filter: url(#id)` 打在 `::before` 上，
 * WebKit（Tauri）经常直接丢掉，看起来就像没做。
 *
 * **这张图只剩三条原语，因为它本来就只用得上三条。** 原实现还有
 * `feComponentTransfer`（`mapped`）与 `feSpecularLighting` → `feComposite`（`litImage`）
 * 两段：末条 `feDisplacementMap` 的 `in` / `in2` 是 `SourceGraphic` 与 `softMap`，
 * 而 `softMap` 来自 `feGaussianBlur in="turbulence"`——那两段的结果**没有任何后继原语
 * 消费**，纯粹是每帧白算。真浏览器里删前删后逐眼比对无差别。
 *
 * 谁在用它、它在哪个引擎上真的画东西：见 `tokens.css` 里
 * `[data-glass-layer='effect']` 那条规则上方的引擎矩阵。
 */
export function LiquidGlassFilter() {
  return (
    <svg
      data-glass-filter="true"
      aria-hidden="true"
      width="0"
      height="0"
      style={{ position: 'absolute', overflow: 'hidden' }}
    >
      <filter
        id="glass-distortion"
        x="0%"
        y="0%"
        width="100%"
        height="100%"
        filterUnits="objectBoundingBox"
        colorInterpolationFilters="sRGB"
      >
        <feTurbulence
          type="fractalNoise"
          baseFrequency="0.01 0.01"
          numOctaves="1"
          seed="5"
          result="turbulence"
        />
        <feGaussianBlur in="turbulence" stdDeviation="3" result="softMap" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="softMap"
          scale="150"
          xChannelSelector="R"
          yChannelSelector="G"
        />
      </filter>
    </svg>
  );
}

export function GlassLayers() {
  return (
    <>
      <div data-glass-layer="effect" aria-hidden="true" />
      <div data-glass-layer="tint" aria-hidden="true" />
      <div data-glass-layer="shine" aria-hidden="true" />
    </>
  );
}

export function LiquidGlass(props: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly overflow?: 'hidden' | 'visible';
}) {
  return (
    <div
      className={props.className}
      data-liquid-glass="true"
      {...(props.overflow === 'visible' ? { 'data-glass-overflow': 'visible' } : {})}
    >
      <GlassLayers />
      <div data-glass-layer="content">{props.children}</div>
    </div>
  );
}
