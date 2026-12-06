import { describe, expect, it } from 'vitest';
import {
  CATCH_UP_MS,
  MAX_INTERVAL_MS,
  MIN_INTERVAL_MS,
  intervalOf,
  startPace,
  stepPace,
  withRenderCost,
} from '@/features/conversation/model/transcript/streaming-reveal.js';

/*
 * 守的不变量：成批到达的正文按积压匀速放出、不一次全给；间隔随渲染耗时退避并有上下限；
 * 不在词中间截断；已显示部分被改写时直接对齐。时钟全部由用例传入。
 */
describe('流式正文的放出节奏', () => {
  const batch = '甲'.repeat(600);

  it('一批到达后按积压分多帧放出，一秒半内放完', () => {
    let pace = startPace(0, 0);
    let shown = '';
    const steps: number[] = [];
    for (let now = MIN_INTERVAL_MS; shown.length < batch.length; now += MIN_INTERVAL_MS) {
      pace = stepPace(pace, batch, shown, now);
      shown = batch.slice(0, pace.shown);
      steps.push(pace.shown);
    }
    expect(steps[0]).toBeGreaterThan(0);
    expect(steps.length).toBeGreaterThan(5);
    expect(steps.length * MIN_INTERVAL_MS).toBeLessThanOrEqual(1500);
    // 积压越多一次放得越多：第一步按积压放，而不是按速度下限。
    expect(steps[0]).toBeGreaterThan((batch.length * MIN_INTERVAL_MS) / (CATCH_UP_MS * 2));
  });

  it('没到间隔不放出', () => {
    const pace = startPace(0, 100);
    expect(stepPace(pace, batch, '', 100 + MIN_INTERVAL_MS - 1)).toBe(pace);
  });

  it('渲染越贵间隔越长，夹在上下限之间', () => {
    expect(intervalOf(withRenderCost(startPace(0, 0), 1))).toBe(MIN_INTERVAL_MS);
    expect(intervalOf(withRenderCost(startPace(0, 0), 40))).toBeGreaterThan(MIN_INTERVAL_MS);
    expect(intervalOf(withRenderCost(startPace(0, 0), 1000))).toBe(MAX_INTERVAL_MS);
  });

  it('渲染贵时放出退避：同样过了 100 毫秒，便宜时放、贵时不放', () => {
    const cheap = withRenderCost(startPace(0, 0), 2);
    const costly = withRenderCost(startPace(0, 0), 80);
    expect(stepPace(cheap, batch, '', 100).shown).toBeGreaterThan(0);
    expect(stepPace(costly, batch, '', 100)).toBe(costly);
    expect(stepPace(costly, batch, '', 400).shown).toBeGreaterThan(0);
  });

  it('落在英文单词中间时延到词尾', () => {
    const text = `${'中'.repeat(60)}internationalization 继续`;
    const pace = stepPace(startPace(0, 0), text, '', 400);
    const cut = text.slice(0, pace.shown);
    expect(cut.endsWith('internationalization') || !/[a-z]$/u.test(cut)).toBe(true);
  });

  it('已显示的部分被改写时直接对齐到新文本', () => {
    const pace = stepPace(startPace(10, 0), '全新的内容', '原来显示的十个字符啊', 1);
    expect(pace.shown).toBe('全新的内容'.length);
  });
});
