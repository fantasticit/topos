import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppSettings } from '@/app/composition/AppSettings.js';
import { initialState, type AppAction } from '@/app/composition/app-state.js';
import { DEFAULT_DESKTOP_PET, DESKTOP_PETS } from '@topos/plugin-desktop-pet/browser';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('桌面宠物设置', () => {
  it('桌面宠物插件停用时设置入口与面板都不挂载', () => {
    const view = render(
      <AppSettings
        scheme={initialState().scheme}
        desktopPetEnabled
        initialPane="pet"
        dispatch={() => undefined}
      />,
    );

    expect(document.querySelector('[data-pet-library]')).not.toBeNull();
    view.rerender(
      <AppSettings
        scheme={initialState().scheme}
        desktopPetEnabled={false}
        initialPane="pet"
        dispatch={() => undefined}
      />,
    );
    expect(document.querySelector('[data-settings-pane="pet"]')).toBeNull();
    expect(document.querySelector('[data-pet-library]')).toBeNull();
  });

  it('独立设置页展示小搭预览，并能关闭桌宠', () => {
    vi.useFakeTimers();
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
    expect(previewPet.getAttribute('data-desktop-pet')).toBe('hand-five');
    act(() => vi.advanceTimersByTime(4_560));
    expect(previewPet.getAttribute('data-desktop-pet')).toBe('idle');
    const control = document.querySelector('[data-pet-visible]') as HTMLElement;
    expect(control.getAttribute('aria-checked')).toBe('true');

    fireEvent.click(control);
    expect(actions.at(-1)).toEqual({ type: 'pet-visibility', visible: false });

    const size = document.querySelector('[aria-label="桌宠大小"]') as HTMLElement;
    expect(size.getAttribute('aria-valuemax')).toBe('400');
    fireEvent.keyDown(size, { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37, which: 37 });
    expect(actions).toContainEqual({ type: 'pet-scale', scale: 0.9 });
  });

  it('实际桌宠放大时预览保持标准尺寸，并可设置独立运行', async () => {
    const saveIndependent = vi.fn(async () => undefined);
    render(
      <AppSettings
        scheme={initialState().scheme}
        petVisible
        petScale={3.3}
        petIndependent={false}
        onSavePetIndependent={saveIndependent}
        dispatch={() => undefined}
      />,
    );

    fireEvent.click(document.querySelector('[data-settings-pane="pet"]') as Element);

    const preview = document.querySelector('[data-pet-preview-mode="true"]') as HTMLElement;
    expect(preview.style.getPropertyValue('--pet-scale')).toBe('1');
    const independent = document.querySelector('[data-pet-independent]') as HTMLElement;
    expect(independent.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(independent);
    expect(saveIndependent).toHaveBeenCalledWith(true);
  });

  it('独立运行设置保存期间阻止并发，失败时给出可操作提示', async () => {
    let rejectSave: ((reason: Error) => void) | undefined;
    const saveIndependent = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );
    const view = render(
      <AppSettings
        scheme={initialState().scheme}
        petVisible
        petIndependent={false}
        onSavePetIndependent={saveIndependent}
        dispatch={() => undefined}
      />,
    );
    fireEvent.click(document.querySelector('[data-settings-pane="pet"]') as Element);
    const independent = document.querySelector('[data-pet-independent]') as HTMLButtonElement;

    fireEvent.click(independent);
    fireEvent.click(independent);
    expect(saveIndependent).toHaveBeenCalledOnce();
    expect(independent.disabled).toBe(true);

    rejectSave?.(new Error('偏好文件不可写'));
    await waitFor(() => expect(independent.disabled).toBe(false));
    expect(view.getByRole('alert').textContent).toContain(
      '独立运行设置未保存：偏好文件不可写。请检查应用数据目录后重试。',
    );
  });

  it('用户目录为空时仍列出全部内置宠物并可切换', () => {
    const actions: AppAction[] = [];
    render(
      <AppSettings
        scheme={initialState().scheme}
        petVisible
        pets={[]}
        dispatch={(action) => actions.push(action)}
      />,
    );

    fireEvent.click(document.querySelector('[data-settings-pane="pet"]') as Element);

    const library = document.querySelector('[data-pet-library]') as Element;
    expect(
      Array.from(library.querySelectorAll('[data-pet-id]'), (entry) =>
        entry.getAttribute('data-pet-id'),
      ),
    ).toEqual(DESKTOP_PETS.map((pet) => pet.id));

    fireEvent.click(
      document.querySelector('[data-pet-library] [data-pet-id="mai-senpai"]') as Element,
    );
    expect(actions).toContainEqual({ type: 'pet-selection', id: 'mai-senpai' });
  });

  it('展示多只宠物、切换选择并能把 AI 创建技能送进输入框', () => {
    const actions: AppAction[] = [];
    const view = render(
      <AppSettings
        scheme={initialState().scheme}
        petVisible
        selectedPetId="cloud-fox"
        pets={[
          {
            ...DEFAULT_DESKTOP_PET,
            id: 'cloud-fox',
            name: '云狐',
            description: '安静陪伴任务的云朵小狐。',
            origin: 'user',
            spritesheet: 'data:image/webp;base64,UklGRg==',
          },
        ]}
        dispatch={(action) => actions.push(action)}
      />,
    );
    fireEvent.click(document.querySelector('[data-settings-pane="pet"]') as Element);
    expect(view.queryByText(/V1/)).toBeNull();
    expect(view.getByLabelText('云狐预览')).not.toBeNull();
    expect(view.getByText('把鼠标移到云狐身上，可以抚摸和触动它。')).not.toBeNull();
    expect(view.getByTitle('云狐 · 随时待命')).not.toBeNull();
    fireEvent.click(view.getByText('云狐'));
    expect(actions).toContainEqual({ type: 'pet-selection', id: 'cloud-fox' });
    fireEvent.click(view.getByText('AI 创造宠物'));
    expect(actions).toContainEqual({ type: 'compose-skill', skill: 'create-desktop-pet' });
  });
});
