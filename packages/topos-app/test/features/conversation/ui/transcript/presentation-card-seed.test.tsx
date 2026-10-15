/**
 * **身份章种子（U7 `avatar.seed`）**：带种子的卡，卡头图标由平台从种子算出头像，色调随身份走
 * ——与活动面板同一套身份算法；种子是不透明串，平台不认任何名字。无种子时取描述符自己的图标与色调。
 *
 * 判据落在结构标志与 `data-tone` 档位上，不落在颜色上；期望值取自被测的那一套身份算法本身。
 */
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { PresentationCard } from '@/features/conversation/ui/transcript/PresentationCard.js';
import { expertIdentityOf } from '@/shared/lib/agent-identity.js';
import { presentationOf, type Presentation } from '@/shared/lib/presentation.js';

afterEach(cleanup);

function viewOf(raw: Record<string, unknown>): Presentation {
  const view = presentationOf(raw);
  if (view === undefined) {
    throw new Error('这份描述本该读得出来');
  }
  return view;
}

const SEED = 'fixture-agent-seed';

describe('卡头的身份章', () => {
  it('带种子：卡头是头像，色调取种子的身份色调', () => {
    const view = viewOf({ title: '合成卡片', tone: 'accent', avatar: { seed: SEED } });
    const { container } = render(<PresentationCard view={view} />);
    const card = container.querySelector('[data-row="view"]');

    expect(card?.querySelector('[data-agent-avatar]')).not.toBeNull();
    expect(card?.getAttribute('data-tone')).toBe(expertIdentityOf(SEED).tone);
  });

  it('不带种子：没有头像，色调取描述符自己的', () => {
    const view = viewOf({ title: '合成卡片', tone: 'accent' });
    const { container } = render(<PresentationCard view={view} />);
    const card = container.querySelector('[data-row="view"]');

    expect(card?.querySelector('[data-agent-avatar]')).toBeNull();
    expect(card?.getAttribute('data-tone')).toBe(view.tone);
  });

  it('两颗不同的种子不必落到同一色调——色调确实随种子走', () => {
    const seeds = ['fixture-a', 'fixture-b', 'fixture-c', 'fixture-d', 'fixture-e'];
    const tones = seeds.map((seed) => {
      const { container } = render(
        <PresentationCard view={viewOf({ title: '合成卡片', avatar: { seed } })} />,
      );
      const tone = container.querySelector('[data-row="view"]')?.getAttribute('data-tone');
      cleanup();
      return tone;
    });

    expect(tones).toEqual(seeds.map((seed) => expertIdentityOf(seed).tone));
    expect(new Set(tones).size).toBeGreaterThan(1);
  });
});
