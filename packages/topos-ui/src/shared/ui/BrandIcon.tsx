import { createContext, useContext, type ReactNode } from 'react';

import styles from './brand-icon.module.css';

/** 一枚品牌图标的两档图像：暗色档缺省即与亮色同图。 */
export interface BrandIconSource {
  readonly src: string;
  readonly darkSrc?: string | undefined;
}

/** 只认内嵌图像，避免向外部图像服务器泄露访问信息。 */
const INLINE_IMAGE = /^data:image\/(?:png|webp|svg\+xml);base64,/u;

const NO_ICONS: ReadonlyMap<string, BrandIconSource> = new Map();
const BrandIconContext = createContext<ReadonlyMap<string, BrandIconSource>>(NO_ICONS);

/**
 * **平台只管按种子取图。** 种子是插件发出的不透明值，图由插件在清单里声明；这里不认识任何一个
 * 具体产品，查不到就由调用方给的占位图标顶上。
 */
export function BrandIconProvider(props: {
  readonly icons: ReadonlyMap<string, BrandIconSource>;
  readonly children: ReactNode;
}) {
  return (
    <BrandIconContext.Provider value={props.icons}>{props.children}</BrandIconContext.Provider>
  );
}

export function useBrandIcon(seed: string | undefined): BrandIconSource | undefined {
  const icons = useContext(BrandIconContext);
  const found = seed === undefined ? undefined : icons.get(seed);
  return found !== undefined && INLINE_IMAGE.test(found.src) ? found : undefined;
}

/** 声明过的种子画它的图（亮暗两档随主题切换）；没有声明就画 `fallback`。 */
export function BrandIcon(props: {
  readonly seed: string | undefined;
  readonly fallback: ReactNode;
  readonly size?: number | undefined;
}) {
  const icon = useBrandIcon(props.seed);
  const size = props.size ?? 20;
  if (icon === undefined) {
    return <>{props.fallback}</>;
  }
  const dark = icon.darkSrc !== undefined && INLINE_IMAGE.test(icon.darkSrc) ? icon.darkSrc : null;
  return (
    <>
      <img
        src={icon.src}
        width={size}
        height={size}
        alt=""
        draggable={false}
        data-brand-icon="light"
        className={dark === null ? styles.icon : styles.light}
      />
      {dark === null ? null : (
        <img
          src={dark}
          width={size}
          height={size}
          alt=""
          draggable={false}
          data-brand-icon="dark"
          className={styles.dark}
        />
      )}
    </>
  );
}
