import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';
import { DEFAULT_DESKTOP_PET } from '@topos/plugin-desktop-pet/browser';

const { completions } = vi.hoisted(() => ({ completions: [] as Array<() => void> }));

vi.mock('@/features/conversation/ui/composer/PetWebglSprite.js', () => ({
  PetWebglSprite: (props: { readonly onComplete: () => void }) => {
    completions.push(props.onComplete);
    return <span data-pet-renderer="mock" />;
  },
}));

const PET = {
  ...DEFAULT_DESKTOP_PET,
  id: 'generation-pet',
  name: '动作代际宠物',
  description: '验证动作切换时的过期完成隔离。',
  origin: 'user',
  spriteVersionNumber: 2,
  columns: 8,
  rows: 11,
  cellWidth: 192,
  cellHeight: 208,
  spritesheet: 'data:image/webp;base64,UklGRg==',
} as const;

afterEach(() => {
  cleanup();
  completions.length = 0;
});

describe('桌宠动作代际', () => {
  it('忽略已被新交互抢占的旧动作完成回调', () => {
    const view = render(<DesktopPet phase="running" pet={PET} />);
    const pet = view.getByRole('button');
    vi.spyOn(pet, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 100,
      bottom: 100,
      width: 100,
      height: 100,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    fireEvent.click(pet, { clientX: 12, clientY: 50, detail: 1 });
    const obsoleteCompletion = completions.at(-1);
    expect(pet.getAttribute('data-desktop-pet')).toBe('run-left');

    fireEvent.click(pet, { clientX: 50, clientY: 50, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');

    act(() => obsoleteCompletion?.());
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
  });
});
