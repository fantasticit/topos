import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';

afterEach(cleanup);

describe('输入框上的小搭桌宠', () => {
  it('会把任务阶段和用户互动变成可观察的动作', () => {
    const view = render(<DesktopPet phase="idle" />);
    const pet = view.getByRole('button');

    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');
    fireEvent.click(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('greet');

    fireEvent.animationEnd(pet.querySelector('img')!);
    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');

    view.rerender(<DesktopPet phase="running" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('working');

    view.rerender(<DesktopPet phase="idle" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('celebrate');
  });
});
