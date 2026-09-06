import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { ProfileFields, emptyProfileDraft } from '@/features/models/ui/model-profile-form.js';

describe('模型配置表单可访问名称', () => {
  it('可见字段标题与输入控件、模态复选框组建立关联', () => {
    render(
      <ProfileFields
        value={{
          ...emptyProfileDraft('channel-1', 'chat'),
          remoteModelId: 'chat-model',
          displayName: '对话模型',
        }}
        onChange={vi.fn()}
      />,
    );

    expect(screen.getByRole('textbox', { name: '模型 ID' })).not.toBeNull();
    expect(screen.getByRole('textbox', { name: '配置名称' })).not.toBeNull();
    expect(screen.getByRole('combobox', { name: '模型类型' })).not.toBeNull();
    expect(screen.getByRole('group', { name: '可接收' })).not.toBeNull();
    expect(screen.getByRole('group', { name: '可生成' })).not.toBeNull();
    expect(screen.getByRole('spinbutton', { name: '随机性（Temperature）' })).not.toBeNull();
    expect(screen.getByRole('spinbutton', { name: '上下文窗口' })).not.toBeNull();
  });
});
