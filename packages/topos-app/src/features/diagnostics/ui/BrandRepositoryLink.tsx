import { useState } from 'react';
import { Copy } from '@topos/ui/icons.js';
import { Tooltip, ActionButton } from '@topos/ui/v6.js';
import { BRAND_REPOSITORY_URL } from '@/shared/lib/brand.js';
import { desktopOpenerOf, openExternalLink } from '@/platform/desktop/open-link.js';
import styles from './system-settings.module.css';

export function BrandRepositoryLink() {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = async () => {
    setFailed(false);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(BRAND_REPOSITORY_URL);
      setCopied(true);
    } catch {
      setFailed(true);
    }
  };
  return (
    <div className={styles.repository}>
      <a
        href={BRAND_REPOSITORY_URL}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          if (desktopOpenerOf(window)) {
            event.preventDefault();
            void openExternalLink(window, BRAND_REPOSITORY_URL);
          }
        }}
      >
        源代码
      </a>
      <Tooltip title="复制项目地址">
        <ActionButton
          emphasis="tool"
          size="small"
          aria-label="复制项目地址"
          icon={<Copy size={14} />}
          onClick={() => void copy()}
        >
          复制地址
        </ActionButton>
      </Tooltip>
      {copied ? <span role="status">已复制</span> : null}
      {failed ? <span role="alert">复制未完成，请选择地址手动复制。</span> : null}
    </div>
  );
}
