import type { PluginDiagnosticPresentation } from '@topos/core';

export interface PluginDiagnosticReport extends PluginDiagnosticPresentation {
  readonly key: string;
}

function ownValue(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  try {
    return Object.getOwnPropertyDescriptor(value, key)?.value;
  } catch {
    // 每个字段独立降级，不能让坏详情连累可用的摘要。
    return undefined;
  }
}

/** 不枚举或序列化插件原始事实；未知协议也必须能安全打开诊断页面。 */
function presentationOf(value: unknown, key: string): PluginDiagnosticPresentation {
  const presentation = ownValue(value, 'presentation');
  if (typeof presentation === 'object' && presentation !== null) {
    const label = ownValue(presentation, 'label');
    const summary = foldLines(ownValue(presentation, 'summary'), 1024);
    const detail = foldLines(ownValue(presentation, 'detail'), 4096);
    if (validText(label, 160) && validText(summary, 1024)) {
      return { label, summary, ...(validText(detail, 4096) ? { detail } : {}) };
    }
  }
  // 精确归属必须可见；转义换行，避免标识本身伪造新的报告行。
  const source = JSON.stringify(key).replace(
    /[\u007f-\u009f\u2028\u2029]/gu,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
  return {
    label: '扩展诊断',
    summary: `插件 ${source} 的诊断摘要缺失或格式无效，请检查该插件版本或导出诊断记录。`,
  };
}

function foldLines(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string' || value.length > limit) {
    return undefined;
  }
  return value.replace(/\r\n|[\r\n\u0085\u2028\u2029]/gu, ' ');
}

function validText(value: unknown, limit: number): value is string {
  return (
    typeof value === 'string' &&
    value.trim().length > 0 &&
    value.length <= limit &&
    [...value].every((char) => {
      const code = char.charCodeAt(0);
      return code >= 32 && (code < 127 || code > 159) && code !== 0x2028 && code !== 0x2029;
    })
  );
}

/** CLI 历史扁平键与 Host 按 owner 分组的事实均保留，降级时也能定位归属。 */
export function pluginDiagnosticReports(
  plugins: Readonly<Record<string, unknown>> = {},
  shape: 'grouped' | 'flat' = 'grouped',
): readonly PluginDiagnosticReport[] {
  return Object.entries(plugins)
    .flatMap(([owner, value]) => {
      if (shape === 'flat') {
        return [{ key: owner, ...presentationOf(value, owner) }];
      }
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return [{ key: owner, ...presentationOf(undefined, owner) }];
      }
      return Object.keys(value).map((id) => ({
        key: `${owner}:${id}`,
        ...presentationOf(ownValue(value, id), `${owner}:${id}`),
      }));
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN') || a.key.localeCompare(b.key, 'zh-CN'));
}
