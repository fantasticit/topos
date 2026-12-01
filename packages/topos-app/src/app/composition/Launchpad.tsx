import { IdentityAvatar } from '@topos/ui/v6.js';
import avatar from '@/assets/meyli/meyli-portrait-256.png';
import { BRAND_NAME } from '@/shared/lib/brand.js';
import styles from '@/shared/ui/panes.module.css';
const logo = new URL('../../assets/meyli/logos/meyli-wordmark-ink.svg', import.meta.url).href;
const darkLogo = new URL('../../assets/meyli/logos/meyli-wordmark-white.svg', import.meta.url).href;
import local from './launchpad-v6.module.css';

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
      <div className={local.brand}>
        <IdentityAvatar src={avatar} name={BRAND_NAME} size={36} />
        <span className={local.wordmark}>
          <img src={logo} className={local.light} alt={BRAND_NAME} />
          <img src={darkLogo} className={local.dark} alt="" aria-hidden="true" />
        </span>
      </div>
      {name === '' ? null : (
        <p className={local.greeting} data-launchpad-greeting={name}>
          {name}，今天想完成什么？
        </p>
      )}
    </section>
  );
}
export { LaunchpadSuggestions } from './HomeSuggestions.js';
