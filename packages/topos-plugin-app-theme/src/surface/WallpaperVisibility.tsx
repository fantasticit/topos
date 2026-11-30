import { createBackgroundVisibilityPreview } from '@topos/ui/background-preview.js';
import { useEffect, useMemo, useState } from 'react';
import { Slider } from 'antd';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import { SettingsRow } from '@topos/ui/v6.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';
import { useWallpaperVisibilityLimit } from '@topos/ui/shared/theme/use-wallpaper-contrast.js';
import type { MediaIndex } from '../media-types.js';

export function WallpaperVisibility(props: {
  value: MediaIndex;
  client: PluginSurfaceClient;
  onChange: (composition: MediaIndex['composition']) => Promise<unknown>;
}) {
  const scheme = useColorScheme();
  const bundled = props.value.selectedId?.startsWith('bundled:') === true;
  const [image, setImage] = useState<{ id: string; src: string }>();
  const [draft, setDraft] = useState<number>();
  const interaction = useMemo(
    () => ({ revision: 0, pending: undefined as number | undefined }),
    [],
  );
  const preview = useMemo(
    () => createBackgroundVisibilityPreview(document.documentElement, setDraft),
    [],
  );
  useEffect(() => {
    interaction.revision++;
    interaction.pending = undefined;
    preview.clear();
    setDraft(undefined);
    return () => {
      interaction.revision++;
      preview.clear();
    };
  }, [preview, scheme, props.value.selectedId, interaction]);
  useEffect(() => {
    let active = true;
    const id = props.value.selectedId;
    if (id) {
      void props.client
        .callControl(bundled ? 'theme.media.bundled.read' : 'theme.media.read', {
          id,
          previewOnly: false,
        })
        .then((raw) => {
          const result = raw as { dataUrl?: string; posterDataUrl?: string };
          const src = result.posterDataUrl ?? result.dataUrl;
          if (active && src) {
            setImage({ id, src });
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [props.client, props.value.selectedId, bundled]);
  const limit = useWallpaperVisibilityLimit(
    image?.id === props.value.selectedId ? image.src : undefined,
    scheme,
    true,
    props.value.selectedId ?? undefined,
  );
  const stored =
    scheme === 'dark'
      ? (props.value.composition.darkVisibility ?? props.value.composition.visibility)
      : props.value.composition.visibility;
  const selected = props.value.selectedId !== null;
  const effective = selected ? Math.min(draft ?? stored, limit) : 0;
  return (
    <SettingsRow
      title="壁纸可见度"
      description={
        <span className="wallpaper-visibility-note" aria-hidden={!selected || stored <= limit}>
          为保证文字清晰，已调整至当前可用范围。
        </span>
      }
    >
      <div className="wallpaper-visibility">
        <Slider
          aria-label="壁纸可见度"
          disabled={!selected}
          min={0}
          max={100}
          tooltip={{ open: false }}
          value={effective}
          onChange={(value) => {
            interaction.revision++;
            interaction.pending = Math.min(value, limit);
            preview.update(interaction.pending);
          }}
          onChangeComplete={(value) => {
            const ticket = ++interaction.revision;
            const target = Math.min(interaction.pending ?? value, limit);
            interaction.pending = undefined;
            preview.update(target);
            if (target === stored) {
              preview.clear();
              setDraft(undefined);
              return;
            }
            const next = {
              ...props.value.composition,
              [scheme === 'dark' ? 'darkVisibility' : 'visibility']: target,
            };
            void props
              .onChange(next)
              .finally(() => {
                if (interaction.revision === ticket) {
                  preview.clear();
                  setDraft(undefined);
                }
              })
              .catch(() => undefined);
          }}
        />
        <output>{effective}%</output>
      </div>
    </SettingsRow>
  );
}
