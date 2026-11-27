import { Avatar } from 'antd';
import styles from './preview.module.css';

/** 同一位伙伴在列表、标题与消息里保持同一份名称头像。 */
export function CompanionAvatar({
  name,
  size,
  group = false,
}: {
  name: string;
  size: number;
  group?: boolean;
}) {
  if (group) {
    return (
      <span
        className={styles.groupAvatar}
        style={{ width: size, height: size }}
        aria-label="文档助理和研究助理"
      >
        <Avatar size={Math.round(size * 0.7)} className={styles.initialAvatar ?? ''}>
          文
        </Avatar>
        <Avatar size={Math.round(size * 0.7)} className={styles.initialAvatar ?? ''}>
          研
        </Avatar>
      </span>
    );
  }
  return (
    <Avatar size={size} className={styles.initialAvatar ?? ''}>
      {name.slice(0, 1)}
    </Avatar>
  );
}
