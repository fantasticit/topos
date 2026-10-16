import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { useRestoreConfigFocus } from '@/app/composition/use-restore-focus.js';

afterEach(cleanup);

function List(props: { readonly restoreFor?: string | undefined }) {
  const ref = useRestoreConfigFocus<HTMLDivElement>(props.restoreFor);
  return (
    <div ref={ref}>
      <button type="button" data-plugin-config-open="a.b">
        a
      </button>
      <button type="button" data-plugin-config-open="c">
        c
      </button>
    </div>
  );
}

describe('从配置二级页返回后焦点回到触发它的「配置」按钮', () => {
  it('挂载时把焦点交给对应插件的按钮', () => {
    const view = render(<List restoreFor="a.b" />);
    expect(document.activeElement).toBe(
      view.container.querySelector('[data-plugin-config-open="a.b"]'),
    );
  });

  it('没有要恢复的目标时不抢焦点', () => {
    render(<List />);
    expect(document.activeElement).toBe(document.body);
  });

  it('目标按钮不存在时安静地什么也不做', () => {
    render(<List restoreFor="missing" />);
    expect(document.activeElement).toBe(document.body);
  });

  it('只在挂载时恢复，之后重渲染不再抢走用户已移走的焦点', () => {
    const view = render(<List restoreFor="a.b" />);
    (view.container.querySelector('[data-plugin-config-open="c"]') as HTMLElement).focus();
    view.rerender(<List restoreFor="a.b" />);
    expect(document.activeElement).toBe(
      view.container.querySelector('[data-plugin-config-open="c"]'),
    );
  });
});
