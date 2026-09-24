import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AppSettings } from '@/app/composition/AppSettings.js';
import { initialState, type AppAction } from '@/app/composition/app-state.js';

afterEach(cleanup);

describe('桌面宠物设置', () => {
  it('独立设置页展示小搭预览，并能关闭桌宠', () => {
    const actions: AppAction[] = [];
    render(
      <AppSettings
        scheme={initialState().scheme}
        petVisible
        dispatch={(action) => actions.push(action)}
      />,
    );

    fireEvent.click(document.querySelector('[data-settings-pane="pet"]') as Element);

    expect(document.querySelector('[data-pet-preview]')).not.toBeNull();
    const previewPet = document.querySelector('[data-pet-preview-mode="true"]') as HTMLElement;
    expect(previewPet).not.toBeNull();
    fireEvent.click(previewPet, { detail: 0 });
    expect(previewPet.getAttribute('data-desktop-pet')).toBe('face-poke');
    fireEvent.animationEnd(previewPet.querySelector('img') as HTMLImageElement);
    expect(previewPet.getAttribute('data-desktop-pet')).toBe('idle');
    const control = document.querySelector('[data-pet-visible]') as HTMLElement;
    expect(control.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(control);
    expect(actions.at(-1)).toEqual({ type: 'pet-visibility', visible: false });
  });
});
