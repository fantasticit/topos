import { cleanup, fireEvent, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DesktopPet } from '@/features/conversation/ui/composer/DesktopPet.js';

afterEach(cleanup);

describe('输入框上的小搭桌宠', () => {
  it('hover、active 与键盘焦点都保持透明背景', () => {
    const css = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../../../src/features/conversation/ui/composer/desktop-pet.module.css',
      ),
      'utf8',
    );

    expect(css).toMatch(/:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:hover,/u);
    expect(css).toMatch(/:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:active,/u);
    expect(css).toMatch(
      /:global\(:root\)[^{]*\.pet:global\(\.ant-btn\)[^{]*:focus-visible\s*\{[^}]*background:\s*transparent/u,
    );
    expect(css).toMatch(/\[data-pet-task-state='working'\] \.particle\s*\{[^}]*pet-particle-rise/u);
    expect(css).toMatch(/\[data-pet-task-state='working'\] \.energyRing\s*\{[^}]*pet-energy-ring/u);
    expect(css).toMatch(/\.workingFrame\s*\{[^}]*pet-working-frame/u);
    expect(css).not.toContain('repeating-conic-gradient');
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?\.particle,[\s\S]*?animation:\s*none/u,
    );
    for (const interaction of [
      'star-tickle',
      'head-pat',
      'face-poke',
      'hand-five',
      'tail-chase',
      'foot-tickle',
    ]) {
      expect(css).toContain(`.image[data-pet-motion='${interaction}']`);
    }
  });

  it('按触摸位置响应不同动作，并在任务完成后坐下', () => {
    const view = render(<DesktopPet phase="idle" />);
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

    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');
    expect(pet.getAttribute('data-pet-task-state')).toBe('idle');
    expect(pet.getAttribute('data-pet-placement')).toBe('right');

    fireEvent.pointerEnter(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('face-poke');

    fireEvent.click(pet, { clientX: 62, clientY: 16, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('star-tickle');
    expect(pet.style.getPropertyValue('--pet-touch-x')).toBe('62%');

    fireEvent.animationEnd(pet.querySelector('img')!);
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');

    fireEvent.click(pet, { clientX: 42, clientY: 3, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('head-pat');

    fireEvent.click(pet, { clientX: 86, clientY: 56, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('tail-chase');

    fireEvent.pointerLeave(pet);
    expect(pet.getAttribute('data-desktop-pet')).toBe('idle');

    fireEvent.click(pet, { clientX: 50, clientY: 88, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('foot-tickle');
    fireEvent.animationEnd(pet.querySelector('img')!);
    expect(pet.getAttribute('data-desktop-pet')).toBe('curious');
    fireEvent.pointerLeave(pet);

    view.rerender(<DesktopPet phase="running" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('working');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    const workingFrames = Array.from(pet.querySelectorAll('img'));
    expect(workingFrames).toHaveLength(6);
    expect(
      workingFrames.every((frame) => frame.getAttribute('src')?.includes('xiaoda-pet-working-')),
    ).toBe(true);

    fireEvent.click(pet, { clientX: 14, clientY: 58, detail: 1 });
    expect(pet.getAttribute('data-desktop-pet')).toBe('hand-five');
    expect(pet.getAttribute('data-pet-task-state')).toBe('working');
    fireEvent.pointerLeave(pet);

    view.rerender(<DesktopPet phase="idle" />);
    expect(pet.getAttribute('data-desktop-pet')).toBe('sitting');
    expect(pet.querySelector('img')?.getAttribute('src')).toContain('xiaoda-pet');
  });
});
