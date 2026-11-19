import { createRequire } from 'node:module';
import path from 'node:path';

const SURFACE_ROOT = '[data-plugin-surface-root]';

/** 把一个 owner 的整页入口打成自包含 ESM；主应用只负责装载，不认识 owner 的组件。 */
export function embeddedSurfaceBuild(packageRoot, entry, fileName = 'embedded.js') {
  const requireFromPackage = createRequire(path.join(packageRoot, 'package.json'));
  const requireFromVite = createRequire(requireFromPackage.resolve('vite'));
  const postcss = requireFromVite('postcss');
  return {
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: {
      emptyOutDir: false,
      outDir: path.join(packageRoot, 'dist/surface-app'),
      lib: {
        entry: path.join(packageRoot, entry),
        formats: ['es'],
        fileName: () => fileName,
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
    plugins: [embeddedStyleContainer(), embeddedCssBoundary(postcss), surfaceCssExport()],
  };
}

const DYNAMIC_CSS_SOURCE = /dynamicCSS(?:\.js)?$/u;
const DYNAMIC_CSS_MODULE = /\/Dom\/dynamicCSS\.js$/u;
const STYLE_CONTAINER_ID = '\0topos-embedded-style-container';

/**
 * 让每个 embedded 包的运行时注入样式（antd cssinjs、rc 组件的滚动锁）落在**自己的**容器里。
 *
 * 缘由：cssinjs 把样式节点按内容哈希挂进 `document.head`，并在引用归零时按哈希删节点
 * （CSS 变量那组无条件删）。embedded 包与宿主各带一份 cssinjs、各有一份缓存，
 * 两边内容相同的节点（同一份主题、同一个 `css-var-_r_0_` 变量类）于是共用同一个 `<style>`；
 * 插件卸载时删掉它，宿主侧栏的按钮在下一次插入之前一直缺变量，内边距与图标间距跳变。
 * 容器按包独立后，删除只会碰到自己插入的节点。
 */
function embeddedStyleContainer() {
  return {
    name: 'topos-embedded-surface-style-container',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (importer?.startsWith(STYLE_CONTAINER_ID) || !DYNAMIC_CSS_SOURCE.test(source)) {
        return undefined;
      }
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved !== null && DYNAMIC_CSS_MODULE.test(resolved.id)
        ? `${STYLE_CONTAINER_ID}:${resolved.id}`
        : undefined;
    },
    load(id) {
      if (!id.startsWith(`${STYLE_CONTAINER_ID}:`)) {
        return undefined;
      }
      const real = JSON.stringify(id.slice(STYLE_CONTAINER_ID.length + 1));
      return `
import { removeCSS as realRemoveCSS, updateCSS as realUpdateCSS } from ${real};
export * from ${real};
let host;
function styleHost() {
  if (host === undefined) {
    host = document.createElement('div');
    host.setAttribute('data-plugin-surface-styles', '');
  }
  if (!host.isConnected) {
    document.head.prepend(host);
  }
  return host;
}
const within = (option) => ({ ...option, attachTo: option?.attachTo ?? styleHost() });
export function updateCSS(css, key, option) {
  return realUpdateCSS(css, key, within(option));
}
export function removeCSS(key, option) {
  return realRemoveCSS(key, within(option));
}
`;
    },
  };
}

function embeddedCssBoundary(postcss) {
  return {
    name: 'topos-embedded-surface-css-boundary',
    transform(source, id) {
      if (!id.endsWith('.css')) {
        return undefined;
      }
      if (
        id.includes('/antd/dist/reset.css') ||
        id.endsWith('/theme/tokens.css') ||
        id.endsWith('/ui/markdown.css')
      ) {
        return { code: '', map: null };
      }
      /*
       * **只有 `standalone.css` 与 `shared/surface.css` 收进界面根。** 弹窗经 portal 渲染在宿主
       * body 下、不在根之内，写在这两份里的弹窗样式嵌入后一条都不命中；弹窗用的类放进
       * `*.overlay.css`（不在这张名单上，原样放行），类名自带命名空间。
       */
      if (!id.endsWith('/standalone.css') && !id.endsWith('/shared/surface.css')) {
        return undefined;
      }
      return { code: scopePageCss(postcss, source), map: null };
    },
  };
}

function scopePageCss(postcss, source) {
  const root = postcss.parse(source);
  root.walkRules((rule) => {
    if (insideKeyframes(rule)) {
      return;
    }
    const selectors = rule.selectors.filter((selector) => !isDocumentShellSelector(selector));
    if (selectors.length === 0) {
      rule.remove();
      return;
    }
    rule.selectors = selectors.map(scopeSelector);
  });
  return root.toString();
}

function isDocumentShellSelector(selector) {
  const value = selector.trim();
  // 文档主题由宿主提供；备用配色不能变成每个插件根自己的变量。
  return (
    /^:root(?:\[[^\]]+\]|:not\([^()]*\))*$/u.test(value) ||
    /^(?:html|body|#root)(?:\[data-surface-page=['"]true['"]\])?$/u.test(value)
  );
}

function insideKeyframes(rule) {
  let parent = rule.parent;
  while (parent !== undefined) {
    if (parent.type === 'atrule' && parent.name.endsWith('keyframes')) {
      return true;
    }
    parent = parent.parent;
  }
  return false;
}

function scopeSelector(selector) {
  const rooted = selector
    .replace(/:root|#root|\bhtml\b|\bbody\b/gu, SURFACE_ROOT)
    .replace(
      /\[data-plugin-surface-root\](\[[^\]]+\])?\s+\[data-plugin-surface-root\]/gu,
      `${SURFACE_ROOT}$1`,
    );
  return rooted.includes(SURFACE_ROOT) ? rooted : `${SURFACE_ROOT} ${rooted}`;
}

function surfaceCssExport() {
  return {
    name: 'topos-embedded-surface-css-export',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const styles = Object.entries(bundle).filter(
          ([, item]) => item.type === 'asset' && item.fileName.endsWith('.css'),
        );
        const chunk = Object.values(bundle).find((item) => item.type === 'chunk');
        if (chunk === undefined || chunk.type !== 'chunk') {
          throw new Error('嵌入式 Surface 构建没有生成 ESM chunk。');
        }
        const css = styles.map(([, item]) => String(item.source)).join('\n');
        chunk.code += `\nexport const __toposSurfaceCss = ${JSON.stringify(css)};\n`;
        for (const [key] of styles) {
          delete bundle[key];
        }
      },
    },
  };
}
