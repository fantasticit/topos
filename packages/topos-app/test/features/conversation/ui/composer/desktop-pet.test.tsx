import { cleanup, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';

afterEach(cleanup);

describe('输入框上的小搭桌宠', () => {
  it('hover、active 与键盘焦点都保持透明背景', () => {
    const css = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../../src/features/conversation/ui/composer/desktop-pet.module.css'),
      'utf8',
    );

    expect(css).toMatch(/:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:hover,/u);
    expect(css).toMatch(/:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:active,/u);
    expect(css).toMatch(/:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:focus-visible\s*\{[^}]*background:\s*transparent/u);
    expect(css).toMatch(/\[data-pet-task-state='working'\]::before\s*\{[^}]*pet-digital-field/u);
    expect(css).toMatch(/\[data-pet-task-state='working'\]::after\s*\{[^}]*pet-floor-ring/u);
    expect(css).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*?\.pet::before,[\s\S]*?animation:\s*none/u);
  });

  it('在右侧响应抚摸和触动，并在任务完成后坐下', () => {
    const view = render(<DesktopPet phase="idle" />);
    const pet = view.getByRole('button');

    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');
    expect(pet.getAttribute('data-pet-task-state')).toBe('idle');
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
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet-working');

    fireEvent.pointerEnter(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('petted');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    fireEvent.pointerLeave(pet);

    view.rerender(<DesktopPet phase="idle" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('sitting');
    expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet');
  });
});
