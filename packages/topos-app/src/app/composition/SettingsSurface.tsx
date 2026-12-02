import { useState, type ComponentProps } from 'react';
import { PluginSurfaceHost } from '@/app/routing/PluginSurfaceHost.js';

/** 设置文档按内容高度展开，统一由设置壳滚动；不把页面型 iframe 留在默认高度。 */
export function SettingsSurface(props: ComponentProps<typeof PluginSurfaceHost>) {
  const [height, setHeight] = useState<number>();
  return (
    <div
      style={{
        height: props.surface.execution === 'embedded' ? undefined : (height ?? 320),
        minWidth: 0,
      }}
      data-settings-surface
    >
      <PluginSurfaceHost
        {...props}
        onReport={(report) => {
          if (report.height !== undefined && Number.isFinite(report.height) && report.height > 0) {
            setHeight(Math.ceil(report.height));
          }
          props.onReport?.(report);
        }}
      />
    </div>
  );
}
