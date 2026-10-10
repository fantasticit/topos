import { describe, expect, it } from 'vitest';

import {
  holderGateOf,
  holderPlaceholderOf,
} from '@/features/conversation/model/composer/holder-gate.js';

const HOLDER = '@fixture/holder';
const row = (state: string, title = '合成运行时') => ({
  id: HOLDER,
  state,
  capability: { title },
});

describe('归属插件处境 → 输入区（S-APP-13a/b/c）', () => {
  it('没有归属或归属插件在运行即放行', () => {
    expect(holderGateOf(null, [row('disabled')]).kind).toBe('open');
    expect(holderGateOf(undefined, [row('disabled')]).kind).toBe('open');
    expect(holderGateOf(HOLDER, [row('active')]).kind).toBe('open');
    expect(holderGateOf(HOLDER, [row('degraded')]).kind).toBe('open');
  });

  it('已停用：整块收起，三段式与占位都说出显示名，不出现插件标识', () => {
    const gate = holderGateOf(HOLDER, [row('disabled')]);
    expect(gate.kind).toBe('blocked');
    if (gate.kind !== 'blocked') {
      throw new Error('unreachable');
    }
    expect(gate.notice.action).toBe('plugins');
    expect(gate.notice.body).toContain('「合成运行时」');
    expect(JSON.stringify(gate)).not.toContain(HOLDER);
    expect(holderPlaceholderOf(gate)).toContain('「合成运行时」');
  });

  it('解析不到显示名走通用说法；不在目录走「新建任务」', () => {
    const blank = holderGateOf(HOLDER, [row('disabled', ' ')]);
    expect(blank.kind).toBe('blocked');
    expect(blank.kind === 'blocked' ? blank.title : '有名字').toBeUndefined();
    expect(JSON.stringify(blank)).not.toContain(HOLDER);
    const absent = holderGateOf(HOLDER, []);
    expect(absent.kind === 'blocked' ? absent.notice.action : undefined).toBe('new-task');
    expect(holderPlaceholderOf(absent)).toBeDefined();
  });

  it('启用但未就绪只禁发送；启动失败转为失败态', () => {
    expect(holderGateOf(HOLDER, [row('activating')]).kind).toBe('starting');
    expect(holderGateOf(HOLDER, [row('failed')]).kind).toBe('failed');
    expect(holderPlaceholderOf(holderGateOf(HOLDER, [row('activating')]))).toBeUndefined();
  });

  it('开关关着即停用，不等运行状态跟上（与宿主拒收同一判据）', () => {
    const gate = holderGateOf(HOLDER, [row('active')], [{ packageName: HOLDER, enabled: false }]);
    expect(gate.kind).toBe('blocked');
    expect(gate.kind === 'blocked' ? gate.notice.action : undefined).toBe('plugins');
    expect(
      holderGateOf(HOLDER, [row('active')], [{ packageName: HOLDER, enabled: true }]).kind,
    ).toBe('open');
  });
});
