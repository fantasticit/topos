import styles from './identity-avatar.module.css';

/** 通用图像身份：圆形裁切由同一组件负责，不绘制头像底板。 */
export function IdentityAvatar({
  name,
  src,
  size = 32,
}: {
  name: string;
  src?: string | undefined;
  size?: number | undefined;
}) {
  return (
    <span className={styles.avatar} style={{ width: size, height: size }} aria-hidden="true">
      {src ? <img src={src} alt="" draggable={false} /> : name.slice(0, 1)}
    </span>
  );
}
