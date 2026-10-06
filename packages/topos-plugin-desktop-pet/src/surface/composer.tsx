import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { createRoot } from 'react-dom/client';
import { useEffect, useState, type CSSProperties } from 'react';

import { DESKTOP_PETS, petPhaseOf, petStatusClip, type PetPhase } from '../browser.js';
import type { DesktopPetPreferences } from '../preferences.js';
import { readPreferences } from './model.js';
import './surface.css';

function phaseOf(value: unknown): PetPhase | undefined {
  const phase =
    typeof value === 'object' && value !== null
      ? (value as { readonly phase?: unknown }).phase
      : undefined;
  return petPhaseOf(phase);
}

function ComposerPet(props: { readonly client: PluginSurfaceClient }) {
  const [preferences, setPreferences] = useState<DesktopPetPreferences | null>(null);
  const [phase, setPhase] = useState<PetPhase | undefined>('idle');
  useEffect(() => {
    let disposed = false;
    const refresh = () =>
      Promise.all([
        readPreferences(props.client),
        props.client.call('conversation.current').catch(() => ({})),
      ]).then(([next, conversation]) => {
        if (!disposed) {
          setPreferences(next);
          setPhase(phaseOf(conversation));
        }
      });
    void refresh();
    const timer = window.setInterval(() => void refresh(), 1000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
    };
  }, [props.client]);
  if (preferences?.visible !== true) {
    return null;
  }
  const pet =
    DESKTOP_PETS.find((item) => item.id === preferences.selectedPetId) ?? DESKTOP_PETS[0]!;
  const actionId = petStatusClip(phase)?.clip ?? 'idle';
  const action = pet.motion.actions.find((item) => item.id === actionId) ?? pet.motion.actions[0]!;
  return (
    <button
      type="button"
      className="composer-pet"
      title={pet.name}
      data-phase={phase ?? 'idle'}
      style={
        {
          '--pet-scale': String(preferences.scale),
          '--pet-strip': `url(${action.strip})`,
          '--pet-columns': String(action.textureColumns ?? action.textureFrameCount),
          '--pet-fps': `${String(action.textureFrameCount / action.fps)}s`,
        } as CSSProperties
      }
    >
      <span aria-hidden="true" />
    </button>
  );
}

export async function mount(element: HTMLElement): Promise<void> {
  const client = await connectPluginSurface('desktop-pet-composer');
  createRoot(element).render(<ComposerPet client={client} />);
}

const root = document.querySelector<HTMLElement>('#root');
if (root !== null) {
  void mount(root).catch(() => {
    root.dataset.surfaceState = 'failed';
  });
}
