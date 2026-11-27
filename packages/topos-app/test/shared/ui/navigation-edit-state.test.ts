import { describe, expect, it, vi } from 'vitest';
import { WindowEditState } from '@/shared/ui/window-edit-state.js';

describe('离开编辑检查点', () => {
  it('最后一轮输入修订变化后不能沿用旧确认，只有当前可见 owner 能丢弃正文', () => {
    const edits = new WindowEditState();
    const discard = vi.fn(() =>
      edits.update('input', false, 0, { revision: 3, navigation: { active: () => true, discard } }),
    );
    const navigation = { active: () => true, discard };
    edits.update('input', true, 0, { revision: 1, navigation });
    const original = edits.navigationState().revision;
    edits.update('input', true, 0, { revision: 2, navigation });
    expect(edits.discardNavigation(original)).toBe(false);
    expect(discard).not.toHaveBeenCalled();
    expect(edits.discardNavigation(edits.navigationState().revision)).toBe(true);
    expect(discard).toHaveBeenCalledOnce();
    expect(edits.navigationState().dirty).toBe(false);
  });
  it('组合输入、待写入、隐藏 owner 或不支持丢弃的编辑不得被冒充完成', () => {
    const edits = new WindowEditState();
    const discard = vi.fn();
    edits.update('input', true, 1, { navigation: { active: () => true, discard } });
    expect(edits.discardNavigation(edits.read().revision)).toBe(false);
    edits.update('input', true, 0, { navigation: { active: () => true, discard } });
    edits.composition(true);
    expect(edits.discardNavigation(edits.read().revision)).toBe(false);
    edits.composition(false);
    edits.update('input', true, 0, { navigation: { active: () => true } });
    expect(edits.discardNavigation(edits.read().revision)).toBe(false);
    edits.update('input', true, 0, { navigation: { active: () => false, discard } });
    expect(edits.navigationState().dirty).toBe(false);
    expect(edits.read().dirty).toBe(true);
    expect(discard).not.toHaveBeenCalled();
  });
  it('导航与退出重叠时分别持有冻结，先完成的一方不能解除另一方冻结', async () => {
    const inert = vi.fn();
    const edits = new WindowEditState(inert);
    const navigation = await edits.freeze();
    const exit = await edits.freeze();
    navigation();
    expect(edits.locked).toBe(true);
    exit();
    expect(edits.locked).toBe(false);
  });
});
