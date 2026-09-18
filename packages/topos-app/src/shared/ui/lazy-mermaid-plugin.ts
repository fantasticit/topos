import type { DiagramPlugin, MermaidInstance } from '@streamdown/mermaid';
import type { MermaidConfig } from 'mermaid';

/**
 * **图表插件：接口照抄 `@streamdown/mermaid`，mermaid 本体用到时才加载。**
 *
 * 原插件在文件开头 `import mermaid from 'mermaid'`，于是 mermaid 连同它的 d3、dagre、
 * roughjs 一起进了首屏主包——实测 630 KB（未压缩），占主包的七分之一，而绝大多数会话
 * 一张图都不画。Streamdown 自己的图表组件本来就是按需加载的，是这一行静态引入把它
 * 打穿了。
 *
 * 语义与原插件逐条对齐：缺省配置相同；`getMermaid(config)` 记下配置；第一次画图前按
 * 当时的配置初始化一次，配置换了（比如切到深色）下一张图重新初始化。差别只有一处：
 * 初始化挪到了第一次画图时——原插件在 `getMermaid(config)` 那一刻就初始化，而那时
 * 手上还没有 mermaid。
 *
 * **这个对象要当模块常量用**（`MarkdownBody` 的 `STATIC_PLUGINS_LIGHT` / `_DARK`）：Streamdown 的 memo
 * 按引用比较 `plugins`。
 */
const DEFAULTS: MermaidConfig = {
  startOnLoad: false,
  theme: 'default',
  securityLevel: 'strict',
  fontFamily: 'monospace',
  suppressErrorRendering: true,
};

export function createLazyMermaidPlugin(options: { config?: MermaidConfig } = {}): DiagramPlugin {
  let config: MermaidConfig = { ...DEFAULTS, ...options.config };
  let initialized = false;
  let loading: Promise<typeof import('mermaid').default> | undefined;
  const load = () => (loading ??= import('mermaid').then((module) => module.default));
  const instance: MermaidInstance = {
    initialize(next) {
      config = { ...DEFAULTS, ...options.config, ...next };
      initialized = false;
    },
    async render(id, source) {
      const mermaid = await load();
      if (!initialized) {
        mermaid.initialize(config);
        initialized = true;
      }
      return mermaid.render(id, source);
    },
  };
  return {
    name: 'mermaid',
    type: 'diagram',
    language: 'mermaid',
    getMermaid(next) {
      if (next !== undefined) {
        instance.initialize(next);
      }
      return instance;
    },
  };
}
