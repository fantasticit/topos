import dashscope from '../../../assets/providers/dashscope.svg';
import { Plug } from 'lucide-react';
import ollama from '../../../assets/providers/ollama.svg';
import deepseek from '../../../assets/providers/deepseek.svg';
import zhipu from '../../../assets/providers/zhipu.svg';
import moonshot from '../../../assets/providers/moonshot.svg';
import volcengine from '../../../assets/providers/volcengine.svg';
import siliconflow from '../../../assets/providers/siliconflow.svg';
import openrouter from '../../../assets/providers/openrouter.svg';
import openai from '../../../assets/providers/openai.svg';
const logos: Readonly<Record<string, string>> = {
  dashscope,
  ollama,
  deepseek,
  zhipu,
  moonshot,
  volcengine,
  siliconflow,
  openrouter,
  openai,
};
/** 品牌图形使用本机资产与当前文字颜色，未知供应商使用通用连接图标。 */
export function ProviderLogo({ id, size = 20 }: { id: string; size?: number }) {
  const logo = logos[id];
  return logo ? (
    <span
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        width: size,
        height: size,
        backgroundColor: 'currentColor',
        maskImage: `url(${logo})`,
        WebkitMaskImage: `url(${logo})`,
        maskSize: 'contain',
        maskRepeat: 'no-repeat',
      }}
    />
  ) : (
    <Plug size={size} strokeWidth={1.8} aria-hidden="true" />
  );
}
