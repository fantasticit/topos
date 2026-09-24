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
    expect(document.querySelector('[data-pet-3d]')).not.toBeNull();
    expect(document.querySelector('canvas[aria-label*="3D 桌宠"]')).not.toBeNull();
    const control = document.querySelector('[data-pet-visible]') as HTMLElement;
    expect(control.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(control);
    expect(actions.at(-1)).toEqual({ type: 'pet-visibility', visible: false });
  });
});
