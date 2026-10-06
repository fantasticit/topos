import { describe, expect, it } from 'vitest';

import { createScopeEpoch } from '@/scope.js';

describe('scope epoch 失效通知', () => {
  it('先封口并清空监听；一个 listener 抛错不阻断其余 listener，重复 expire 不重放', () => {
    const scope = createScopeEpoch('user', 'local');
    const handle = scope.handle();
    const seen: string[] = [];
    handle.onInvalidate(() => {
      seen.push('first');
      throw new Error('injected listener failure');
    });
    handle.onInvalidate(() => seen.push('second'));

    expect(() => scope.expire()).not.toThrow();
    scope.expire();

    expect(seen).toEqual(['first', 'second']);
    expect(() => handle.assertActive()).toThrow('已失效');
  });
});
