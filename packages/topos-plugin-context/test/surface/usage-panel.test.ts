/** 用量浮层正文的三态与分类过滤（结构判据，不断言文案）。 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { usageOf } from '@/surface/usage-model';
import { UsagePanel, compactTokens } from '@/surface/usage-panel';

function html(state: Parameters<typeof UsagePanel>[0]['state']): string {
  return renderToStaticMarkup(createElement(UsagePanel, { state }));
}

describe('用量浮层正文', () => {
  it('没数时是加载态，失败时是告警态', () => {
    expect(html({ failed: false })).toContain('data-context-usage-state="loading"');
    expect(html({ failed: true, usage: usageOf({}) })).toContain(
      'data-context-usage-state="failed"',
    );
  });

  it('只列非空分类，并标出上限来源', () => {
    const markup = html({
      failed: false,
      usage: usageOf({
        estimatedTokens: 10,
        limitTokens: 100,
        limitSource: 'assumed',
        parts: [
          { kind: 'system', estimatedTokens: 10 },
          { kind: 'tools', estimatedTokens: 0 },
        ],
      }),
    });

    expect(markup).toContain('data-context-usage-part="system"');
    expect(markup).not.toContain('data-context-usage-part="tools"');
    expect(markup).toContain('data-context-usage-limit="assumed"');
  });

  it('紧凑计数按量级取单位', () => {
    expect([999, 1_500, 52_300, 2_500_000].map(compactTokens)).toEqual([
      '999',
      '1.5K',
      '52K',
      '2.5M',
    ]);
  });
});
