import { useEffect, useState } from 'react';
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
  useEffect(() => {
    let active = true;
    const id = props.value.selectedId;
    if (id) {
      void props.client
        .callControl(bundled ? 'theme.media.bundled.read' : 'theme.media.read', {
          id,
          previewOnly: !bundled,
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
  );
  const stored =
    scheme === 'dark'
      ? (props.value.composition.darkVisibility ?? props.value.composition.visibility)
      : props.value.composition.visibility;
  return (
    <SettingsRow
      title="壁纸可见度"
      description={stored > limit ? '为保证文字清晰，已调整至当前可用范围。' : undefined}
    >
      <div className="wallpaper-visibility">
        <Slider
          aria-label="壁纸可见度"
          min={0}
          max={limit}
          tooltip={{ open: false }}
          value={Math.min(draft ?? stored, limit)}
          onChange={(value) => setDraft(Math.min(value, limit))}
          onChangeComplete={(value) => {
            const next = {
              ...props.value.composition,
              [scheme === 'dark' ? 'darkVisibility' : 'visibility']: Math.min(value, limit),
            };
            void props
              .onChange(next)
              .then(() => setDraft(undefined))
              .catch(() => setDraft(undefined));
          }}
        />
        <output>{Math.min(draft ?? stored, limit)}%</output>
      </div>
    </SettingsRow>
  );
}
