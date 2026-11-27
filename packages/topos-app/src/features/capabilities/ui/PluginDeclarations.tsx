import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import type { PluginDeclarationSummary } from '@/features/capabilities/model/plugin-management.js';
export function PluginDeclarations({ value }: { readonly value: PluginDeclarationSummary }) {
  return (
    <SettingsGroup title="声明的能力" description="清单声明不代表已授予运行或资源访问权限。">
      <SettingsRow title="工具与操作">
        <span>
          {value.tools} 项工具 · {value.controls} 项操作
        </span>
      </SettingsRow>
      {value.surfaces.map((surface, index) => (
        <SettingsRow key={`${surface.slot}-${index}`} title={surface.title}>
          {null}
        </SettingsRow>
      ))}
    </SettingsGroup>
  );
}
