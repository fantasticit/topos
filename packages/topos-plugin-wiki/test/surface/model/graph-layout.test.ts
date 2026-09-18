import { expect, it } from 'vitest';
import { layoutGraph, type Point } from '@/surface/model/graph-layout.js';

const WIDTH = 760;
const HEIGHT = 520;

function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

it('同一份输入布局完全一致，且每个点都落在画布内', () => {
  const paths = ['a', 'b', 'c', 'd', 'e', 'f'];
  const links = [
    ['a', 'b'],
    ['b', 'c'],
    ['d', 'e'],
  ] as const;
  const once = layoutGraph(paths, links, WIDTH, HEIGHT);
  const again = layoutGraph(paths, links, WIDTH, HEIGHT);
  expect([...once]).toEqual([...again]);
  for (const point of once.values()) {
    expect(Number.isFinite(point.x) && Number.isFinite(point.y)).toBe(true);
    expect(point.x >= 0 && point.x <= WIDTH).toBe(true);
    expect(point.y >= 0 && point.y <= HEIGHT).toBe(true);
  }
});

it('有链接的两页比没有链接的两页更近——图的全部意义就在这一条', () => {
  const paths = ['hub', 'near', 'far-one', 'far-two', 'far-three', 'far-four'];
  const points = layoutGraph(
    paths,
    [
      ['hub', 'near'],
      ['far-one', 'far-two'],
      ['far-two', 'far-three'],
      ['far-three', 'far-four'],
    ],
    WIDTH,
    HEIGHT,
  );
  const linked = distance(points.get('hub')!, points.get('near')!);
  for (const other of ['far-one', 'far-two', 'far-three', 'far-four']) {
    expect(linked).toBeLessThan(distance(points.get('hub')!, points.get(other)!));
  }
});

it('指向图外的链接与自环被忽略，不把端点拽向不存在的位置', () => {
  const paths = ['a', 'b'];
  const clean = layoutGraph(paths, [['a', 'b']], WIDTH, HEIGHT);
  const noisy = layoutGraph(
    paths,
    [
      ['a', 'b'],
      ['a', 'missing'],
      ['missing', 'b'],
      ['a', 'a'],
    ],
    WIDTH,
    HEIGHT,
  );
  expect([...noisy]).toEqual([...clean]);
});

it('空输入得到空布局，单页不产生 NaN', () => {
  expect([...layoutGraph([], [], WIDTH, HEIGHT)]).toEqual([]);
  const single = layoutGraph(['only'], [], WIDTH, HEIGHT).get('only')!;
  expect(Number.isFinite(single.x) && Number.isFinite(single.y)).toBe(true);
});
