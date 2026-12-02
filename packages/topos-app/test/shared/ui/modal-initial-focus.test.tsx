import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { Button, Input } from 'antd';
import { AppModal } from '@/shared/ui/AppOverlay.js';

afterEach(cleanup);

describe('弹窗初始焦点', () => {
  it('进入可编辑输入，跳过关闭按钮和只读内容', async () => {
    render(
      <AppModal open>
        <Input readOnly />
        <Input aria-label="名称" />
      </AppModal>,
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: '名称' })),
    );
  });

  it('没有输入时进入主要操作', async () => {
    render(
      <AppModal open footer={<Button type="primary" aria-label="继续操作" />}>
        内容
      </AppModal>,
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: '继续操作' })),
    );
  });
});
