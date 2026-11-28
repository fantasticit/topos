import dashscope from '../../../assets/providers/dashscope.svg?raw';
import ollama from '../../../assets/providers/ollama.svg?raw';
import deepseek from '../../../assets/providers/deepseek.svg?raw';
import zhipu from '../../../assets/providers/zhipu.svg?raw';
import moonshot from '../../../assets/providers/moonshot.svg?raw';
import volcengine from '../../../assets/providers/volcengine.svg?raw';
import siliconflow from '../../../assets/providers/siliconflow.svg?raw';
import openrouter from '../../../assets/providers/openrouter.svg?raw';
import openai from '../../../assets/providers/openai.svg?raw';
import styles from './provider-logo.module.css';

const logos = new Map(
  Object.entries({
    dashscope,
    ollama,
    deepseek,
    zhipu,
    moonshot,
    volcengine,
    siliconflow,
    openrouter,
    openai,
  }),
);
/** 仅渲染构建时导入的许可资产，不接受来自配置或网络的 SVG 正文。 */
export function ProviderLogo({
  id,
  name,
  size = 20,
}: {
  id: string;
  name?: string | undefined;
  size?: number;
}) {
  const logo = logos.get(id);
  const initial = Array.from((name || id).trim())[0]?.toLocaleUpperCase() ?? '?';
  return logo ? (
    <span
      className={styles.logo}
      aria-hidden="true"
      data-provider-logo={id}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: logo }}
    />
  ) : (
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
