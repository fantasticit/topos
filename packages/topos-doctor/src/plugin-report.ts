import type { PluginDiagnosticPresentation } from '@topos/core';

export interface PluginDiagnosticReport extends PluginDiagnosticPresentation {
  readonly key: string;
}

function ownValue(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  return Object.getOwnPropertyDescriptor(value, key)?.value;
}

/** 不枚举或序列化插件原始事实；未知协议也必须能安全打开诊断页面。 */
function presentationOf(value: unknown): PluginDiagnosticPresentation {
  try {
    const presentation = ownValue(value, 'presentation');
    if (typeof presentation === 'object' && presentation !== null) {
      const label = ownValue(presentation, 'label');
      const summary = ownValue(presentation, 'summary');
      const detail = ownValue(presentation, 'detail');
      if (
        validText(label, 160) &&
        validText(summary, 1024) &&
        (detail === undefined || validText(detail, 4096))
      ) {
        return { label, summary, ...(detail === undefined ? {} : { detail }) };
      }
    }
  } catch {
    // 坏插件的访问器不应中断其他诊断项。
  }
  return { label: '扩展诊断', summary: '无法读取诊断摘要，请检查插件版本或导出诊断记录。' };
}

function validText(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= limit &&
    [...value].every((char) => {
      const code = char.charCodeAt(0);
      return code >= 32 && (code < 127 || code > 159);
    })
  );
}

/** CLI 历史扁平键与 Host 按 owner 分组的事实均保留，身份只用于稳定索引。 */
export function pluginDiagnosticReports(
  plugins: Readonly<Record<string, unknown>> = {},
  shape: 'grouped' | 'flat' = 'grouped',
): readonly PluginDiagnosticReport[] {
  return Object.entries(plugins)
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([owner, value]) => {
      if (shape === 'flat') {
        return [{ key: owner, ...presentationOf(value) }];
      }
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return [{ key: owner, ...presentationOf(undefined) }];
      }
      return Object.keys(value)
        .sort((a, b) => a.localeCompare(b))
        .map((id) => ({
          key: `${owner}:${id}`,
          ...presentationOf(ownValue(value, id)),
        }));
    });
}
