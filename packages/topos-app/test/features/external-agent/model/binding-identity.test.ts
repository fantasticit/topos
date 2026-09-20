import { describe, expect, it } from 'vitest';

import {
  externalRuntimeNameOf,
  shortWorkdirOf,
} from '@/features/external-agent/model/binding-identity.js';

describe('绑定那一位的运行时名字', () => {
  it('按绑定上的档案标识取「Agent 运行时」里那份档案的名字', () => {
    const name = externalRuntimeNameOf('rt-7', [
      { id: '', label: '内置' },
      { id: 'rt-7', label: '审阅用 Claude', provider: 'claude' },
      { id: 'rt-8', label: '另一条', provider: 'codex' },
    ]);
    expect(name).toBe('审阅用 Claude');
  });

  it('档案表里没有这一条时交 undefined，绝不退回那个内部标识', () => {
    expect(externalRuntimeNameOf('rt-7', [{ id: 'rt-8', label: '另一条' }])).toBeUndefined();
    expect(externalRuntimeNameOf('rt-7', undefined)).toBeUndefined();
    expect(externalRuntimeNameOf('', [{ id: '', label: '内置' }])).toBeUndefined();
  });
});

describe('工作目录的短形式', () => {
  it('家目录收成 ~，其余段原样保留', () => {
    expect(shortWorkdirOf('/Users/tester/code/topos')).toBe('~/code/topos');
    expect(shortWorkdirOf('/home/tester/code/topos')).toBe('~/code/topos');
    expect(shortWorkdirOf('C:\\Users\\tester\\code\\topos')).toBe('~\\code\\topos');
  });

  it('层级过深时只留末尾两段，中间用省略号顶掉', () => {
    expect(shortWorkdirOf('/Users/tester/Documents/code/topos-worktrees/batch')).toBe(
      '~/…/topos-worktrees/batch',
    );
    expect(shortWorkdirOf('/opt/a/b/c/d/e')).toBe('/…/d/e');
  });

  it('不是家目录下的浅路径原样交出，空串也不编一个', () => {
    expect(shortWorkdirOf('/opt/project')).toBe('/opt/project');
    expect(shortWorkdirOf('')).toBe('');
    expect(shortWorkdirOf('/Users/tester')).toBe('~');
  });
});
