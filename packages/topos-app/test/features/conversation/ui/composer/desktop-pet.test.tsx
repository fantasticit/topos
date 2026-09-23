import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';

afterEach(cleanup);

describe('输入框上的小搭桌宠', () => {
  it('在右侧响应抚摸和触动，并在任务完成后坐下', () => {
    const view = render(<DesktopPet phase="idle" />);
    const pet = view.getByRole('button');

    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');
    expect(pet.getAttribute('data-pet-placement')).toBe('right');

    fireEvent.pointerEnter(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('petted');

    fireEvent.animationEnd(pet.querySelector('img')!);
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.click(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('touched');

    fireEvent.pointerLeave(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');

    fireEvent.pointerEnter(pet);
    fireEvent.pointerMove(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('petted');
    fireEvent.animationEnd(pet.querySelector('img')!);
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    fireEvent.pointerLeave(pet);

    view.rerender(<DesktopPet phase="running" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('working');
    expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet-working');

    view.rerender(<DesktopPet phase="idle" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('sitting');
    expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet');
  });
});
