import { BRAND_NAME } from '@/shared/lib/brand.js';
import styles from '@/shared/ui/panes.module.css';

/*
 * 从 `AppPanes.tsx` 搬出来单独成文件：起始页是首屏，而那个文件里还住着插件、扩展能力、
 * 专家那几页——打包按文件切分，它们同住一个文件就没法按路由懒加载。
 */

/**
 * 起始页。**填过称呼就用它打招呼**——引导页问的那一句，用户在这里第一次看到回报；
 * 没填过（或跳过了）就退回产品名，不编一个"朋友""亲"出来。
 */
export function Launchpad(props: { userName?: string | undefined }) {
  const name = (props.userName ?? '').trim();
  return (
    <section data-view="launchpad" data-empty-thread="false" className={styles.launchpad}>
      <h1 className={styles.title} data-launchpad-greeting={name === '' ? 'none' : name}>
        {name === '' ? '今天想推进什么？' : `${name}，今天想推进什么？`}
      </h1>
      <p className={styles.hint} data-launchpad-description="true">
        {BRAND_NAME} 会结合当前工作区、文件与能力，持续完成这项工作
      </p>
    </section>
  );
}
