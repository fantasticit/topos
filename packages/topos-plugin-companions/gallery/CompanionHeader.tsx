import { Button } from 'antd';
import { GearSix } from '@phosphor-icons/react';
import { CompanionAvatar } from './CompanionAvatar.js';
import type { Screen } from './fixtures.js';
import styles from './preview.module.css';

export function CompanionHeader({
  title,
  subtitle,
  navigate,
}: {
  title: string;
  subtitle: string;
  navigate: (screen: Screen) => void;
}) {
  return (
    <header className={styles.header ?? ''}>
      <CompanionAvatar name={title} size={36} group={title === '交付讨论'} />
      <div className={styles.headerText ?? ''}>
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <Button
        type="text"
        icon={<GearSix size={20} />}
        aria-label="伙伴资料与设置"
        onClick={() => navigate('profile')}
      />
    </header>
  );
}
