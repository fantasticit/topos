import { describe, expect, test } from 'vitest';
import { commandHasRealPush, realPushCommands, reviewSatisfied } from './guard-push-review.mjs';

describe('推送前独立审查门禁', () => {
  test('真实 push 需要 review 门禁', () => {
    expect(commandHasRealPush('git push')).toBe(true);
    expect(commandHasRealPush('git push origin feat/foo')).toBe(true);
    expect(commandHasRealPush('git push -u origin feat/foo')).toBe(true);
    expect(commandHasRealPush('git add . && git push')).toBe(true);
  });

  test('dry-run / -n 的 push 不触发门禁', () => {
    expect(commandHasRealPush('git push --dry-run')).toBe(false);
    expect(commandHasRealPush('git push -n origin feat/foo')).toBe(false);
  });

  test('非 push 的 Git 命令不触发门禁', () => {
    expect(commandHasRealPush('git commit -m x')).toBe(false);
    expect(commandHasRealPush('git fetch origin')).toBe(false);
    expect(commandHasRealPush('pnpm test')).toBe(false);
  });

  test('跳过 Git 全局选项也能识别 push', () => {
    expect(commandHasRealPush('git -C /repo push origin feat/foo')).toBe(true);
    expect(commandHasRealPush('git -c user.name=x push')).toBe(true);
  });

  test('保留每个 push 指向工作树的 Git 全局参数', () => {
    expect(realPushCommands('git -C "/repo one" push origin feat/a')).toEqual([
      {
        sub: 'push',
        args: ['origin', 'feat/a'],
        globalArgs: ['-C', '/repo one'],
      },
    ]);
  });

  test('标记 SHA 与 HEAD 一致才算已 review', () => {
    expect(reviewSatisfied('abc123', 'abc123')).toBe(true);
  });

  test('标记缺失、不匹配或 HEAD 为空均视为未 review', () => {
    expect(reviewSatisfied('abc123', 'def456')).toBe(false);
    expect(reviewSatisfied('abc123', null)).toBe(false);
    expect(reviewSatisfied('abc123', '')).toBe(false);
    expect(reviewSatisfied(null, 'abc123')).toBe(false);
    expect(reviewSatisfied('', '')).toBe(false);
  });
});
