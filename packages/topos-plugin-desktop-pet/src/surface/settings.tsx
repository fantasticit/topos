import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { createRoot } from 'react-dom/client';
import { useEffect, useState } from 'react';

import { DESKTOP_PETS, DESKTOP_PET_SCALE_MAX, DESKTOP_PET_SCALE_MIN } from '../browser.js';
import type { DesktopPetPreferences } from '../preferences.js';
import { messageOf, readPreferences, savePreferences } from './model.js';
import './surface.css';

function PetSettings(props: { readonly client: PluginSurfaceClient }) {
  const [preferences, setPreferences] = useState<DesktopPetPreferences | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    void readPreferences(props.client).then(setPreferences, () =>
      setError('桌面宠物设置暂时无法读取。请检查插件状态后重试。'),
    );
  }, [props.client]);
  const update = (patch: Partial<DesktopPetPreferences>) => {
    if (preferences === null) {
      return;
    }
    const next = { ...preferences, ...patch };
    setPreferences(next);
    setError('');
    void savePreferences(props.client, next).then(setPreferences, (reason: unknown) =>
      setError(messageOf(reason, '设置未能保存。请稍后重试。')),
    );
  };
  if (preferences === null) {
    return <main className="state">{error || '正在读取桌面宠物设置…'}</main>;
  }
  const selected =
    DESKTOP_PETS.find((pet) => pet.id === preferences.selectedPetId) ?? DESKTOP_PETS[0]!;
  return (
    <main className="settings">
      <header>
        <h1>桌面宠物</h1>
        <p>选择在任务输入区陪伴你的角色。</p>
      </header>
      {error === '' ? null : (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <section className="setting-row">
        <span>
          <strong>显示桌面宠物</strong>
          <small>在输入区旁显示当前角色。</small>
        </span>
        <input
          type="checkbox"
          aria-label="显示桌面宠物"
          checked={preferences.visible}
          onChange={(event) => update({ visible: event.target.checked })}
        />
      </section>
      <section className="setting-row">
        <span>
          <strong>独立运行</strong>
          <small>主窗口关闭后继续显示桌面宠物。</small>
        </span>
        <input
          type="checkbox"
          aria-label="独立运行桌面宠物"
          checked={preferences.independent}
          onChange={(event) => update({ independent: event.target.checked })}
        />
      </section>
      <section className="setting-row">
        <span>
          <strong>显示大小</strong>
          <small>{Math.round(preferences.scale * 100)}%</small>
        </span>
        <input
          type="range"
          aria-label="桌面宠物大小"
          min={DESKTOP_PET_SCALE_MIN * 100}
          max={DESKTOP_PET_SCALE_MAX * 100}
          step="10"
          value={preferences.scale * 100}
          onChange={(event) => update({ scale: Number(event.target.value) / 100 })}
        />
      </section>
      <section className="preview" aria-label={`${selected.name}预览`}>
        <span className="pet-still" style={{ backgroundImage: `url(${selected.spritesheet})` }} />
        <span>
          <strong>{selected.name}</strong>
          <small>{selected.description}</small>
        </span>
      </section>
      <section>
        <h2>我的宠物</h2>
        <div className="pet-grid">
          {DESKTOP_PETS.map((pet) => (
            <button
              type="button"
              className="pet-card"
              data-selected={String(pet.id === selected.id)}
              key={pet.id}
              onClick={() => update({ selectedPetId: pet.id })}
            >
              <span className="pet-thumb" style={{ backgroundImage: `url(${pet.spritesheet})` }} />
              <span>
                <strong>{pet.name}</strong>
                <small>{pet.description}</small>
              </span>
            </button>
          ))}
        </div>
      </section>
      <button
        type="button"
        className="primary"
        onClick={() =>
          void props.client.call('composer.insertText', {
            text: '请帮我创造一只新的桌面宠物。先和我确认角色视觉方向，再生成并校验完整动画宠物包。',
          })
        }
      >
        使用 AI 创造宠物
      </button>
    </main>
  );
}

export async function mount(element: HTMLElement): Promise<void> {
  const client = await connectPluginSurface('desktop-pet-settings');
  createRoot(element).render(<PetSettings client={client} />);
}

const root = document.querySelector<HTMLElement>('#root');
if (root !== null) {
  void mount(root).catch(() => {
    root.textContent = '桌面宠物设置暂时无法打开。';
  });
}
