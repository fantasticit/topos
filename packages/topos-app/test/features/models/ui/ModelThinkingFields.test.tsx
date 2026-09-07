import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ThinkingConfig } from '@topos/core/thinking';
import {
  ProfileFields,
  emptyProfileDraft,
  validProfileDraft,
} from '@/features/models/ui/model-profile-form.js';
afterEach(cleanup);

function Harness({ onSave }: { onSave: (thinking: ThinkingConfig | undefined) => void }) {
  const [draft, setDraft] = useState({
    ...emptyProfileDraft('channel', 'model'),
    thinking: {
      kind: 'levels' as const,
      mapping: 'reasoning_effort' as const,
      defaultValue: 'high',
      options: [{ value: 'high', enabled: true }],
    },
  } as ReturnType<typeof emptyProfileDraft>);
  return (
    <>
      <ProfileFields value={draft} onChange={setDraft} />
      <button disabled={!validProfileDraft(draft)} onClick={() => onSave(draft.thinking)}>
        提交配置
      </button>
    </>
  );
}

describe('模型思考表单接线', () => {
  it('取消默认档位阻止保存，重新勾选后可保存', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Harness onSave={onSave} />);
    await user.click(screen.getByRole('checkbox', { name: 'high' }));
    await user.click(screen.getByRole('button', { name: '提交配置' }));
    expect(onSave).not.toHaveBeenCalled();
    await user.click(screen.getByRole('checkbox', { name: 'high' }));
    await user.click(screen.getByRole('button', { name: '提交配置' }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ defaultValue: 'high' }));
  });

  it('自定义项添加后保存到同一组选项，重复值不能覆盖已有项', async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();
    render(<Harness onSave={onSave} />);
    await user.click(screen.getByRole('button', { name: '自定义' }));
    await user.type(screen.getByLabelText('显示名称'), '深度分析');
    await user.type(screen.getByLabelText('参数值'), 'ultra');
    await user.click(screen.getByRole('button', { name: /添\s*加/ }));
    await user.click(screen.getByRole('button', { name: '自定义' }));
    await user.type(screen.getByLabelText('参数值'), 'ultra');
    await user.click(screen.getByRole('button', { name: /添\s*加/ }));
    await user.click(screen.getByRole('button', { name: '提交配置' }));
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        options: [
          { value: 'high', enabled: true },
          { value: 'ultra', label: '深度分析', enabled: true },
        ],
      }),
    );
  });
});
