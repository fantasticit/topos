import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ComposerModel } from '@/features/models/ui/ComposerModel.js';
afterEach(cleanup);
it('模型为空时配置动作直接进入真实配置回调', () => {
  const configure = vi.fn();
  const select = vi.fn();
  const view = render(
    <ComposerModel models={[]} currentModelId={null} onSelect={select} onConfigure={configure} />,
  );
  fireEvent.click(view.container.querySelector('[data-composer-model]')!);
  expect(configure).toHaveBeenCalledOnce();
  expect(select).not.toHaveBeenCalled();
});
