/**
 * **目录页：输入没变，就不重新筛卡片。**
 *
 * 插件、技能、专家这几页挂在根组件下，后台任务流式输出时每一帧都随之重渲。数百张卡片
 * 的筛选与分类从前每次渲染都现算一遍。判据数的是筛选与分类函数被调了几次。
 */
import { act, cleanup, render } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

const counts = vi.hoisted(() => ({ catalog: 0, categories: 0 }));

vi.mock('@/features/skill-catalog/index.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/skill-catalog/index.js')>();
  return {
    ...actual,
    catalogItemsOf: (...args: Parameters<typeof actual.catalogItemsOf>) => {
      counts.catalog += 1;
      return actual.catalogItemsOf(...args);
    },
  };
});

vi.mock('@/features/skill-catalog/model/summon-catalog.js', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/skill-catalog/model/summon-catalog.js')>();
  return {
    ...actual,
    categoriesOf: (...args: Parameters<typeof actual.categoriesOf>) => {
      counts.categories += 1;
      return actual.categoriesOf(...args);
    },
  };
});

const { ConnectorsPane } = await import('@/app/composition/AppPanes.js');
const { SummonCatalogPane } = await import('@/features/skill-catalog/ui/SummonCatalog.js');

afterEach(() => {
  cleanup();
  counts.catalog = 0;
  counts.categories = 0;
});

function underRerenderingParent(child: () => React.ReactNode): () => void {
  let bump = (): void => undefined;
  function Parent() {
    const [tick, setTick] = useState(0);
    bump = () => setTick((value) => value + 1);
    return <div data-tick={tick}>{child()}</div>;
  }
  render(<Parent />);
  return () => act(() => bump());
}

const SKILLS = [{ name: 'research', description: '检索资料' }];

it('技能页：父组件重渲时不重新筛目录', () => {
  const bump = underRerenderingParent(() => <ConnectorsPane defaultTab="skills" skills={SKILLS} />);
  counts.catalog = 0;
  bump();
  bump();
  expect(counts.catalog).toBe(0);
});

it('专家目录：父组件重渲时不重新分类', () => {
  const cards: never[] = [];
  const bump = underRerenderingParent(() => <SummonCatalogPane cards={cards} query="" />);
  counts.categories = 0;
  bump();
  bump();
  expect(counts.categories).toBe(0);
});
