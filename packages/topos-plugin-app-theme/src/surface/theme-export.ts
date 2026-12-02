import type { SurfaceThemePack } from './model.js';
/** 与导入共用主题 JSON 形状，不包含本机路径或密钥。 */
export function exportThemePack(pack: SurfaceThemePack): void {
  const data = {
    ...pack,
    id: pack.origin === 'user' ? pack.id : `local-${pack.id}`,
    name: pack.origin === 'user' ? pack.name : `${pack.name} 副本`,
    origin: 'user',
    schemaVersion: 1,
  };
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = 'meyli-theme.json';
  document.body.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}
