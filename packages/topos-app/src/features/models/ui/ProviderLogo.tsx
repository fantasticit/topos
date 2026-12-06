import { Terminal } from 'lucide-react';
import { logoIdOf } from '../model/model-providers.js';
import styles from './provider-logo.module.css';

const assets = import.meta.glob<string>('../../../assets/providers/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
});
const logos = new Map(
  Object.entries(assets).map(([file, svg]) => [file.split('/').at(-1)!.replace('.svg', ''), svg]),
);
/** 仅渲染构建时导入的许可资产，不接受来自配置或网络的 SVG 正文。 */
export function ProviderLogo({
  id,
  name,
  size = 20,
  fallback = 'initial',
}: {
  id: string;
  name?: string | undefined;
  size?: number;
  fallback?: 'initial' | 'terminal';
}) {
  const asset = logoIdOf(id);
  const logo = asset === null ? undefined : logos.get(asset);
  const initial = Array.from((name || id).trim())[0]?.toLocaleUpperCase() ?? '?';
  if (logo) {
    return (
      <span
        className={styles.logo}
        aria-hidden="true"
        data-provider-logo={id}
        style={{ width: size, height: size }}
        dangerouslySetInnerHTML={{ __html: logo }}
      />
    );
  }
  if (fallback === 'terminal') {
    return (
      <span className={styles.logo} aria-hidden="true" style={{ width: size, height: size }}>
        <Terminal size={size} />
      </span>
    );
  }
  return (
    <span
      className={`${styles.logo} ${styles.initial}`}
      aria-hidden="true"
      style={{ width: size, height: size }}
      data-provider-initial={initial}
    >
      {initial}
    </span>
  );
}
