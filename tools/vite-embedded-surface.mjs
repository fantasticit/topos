import { createRequire } from 'node:module';
import path from 'node:path';

const SURFACE_ROOT = '[data-plugin-surface-root]';

/** 把一个 owner 的整页入口打成自包含 ESM；主应用只负责装载，不认识 owner 的组件。 */
export function embeddedSurfaceBuild(packageRoot, entry) {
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
        fileName: () => 'embedded.js',
      },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
    plugins: [embeddedCssBoundary(postcss), surfaceCssExport()],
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
    if (rule.selectors.every(isDocumentShellSelector)) {
      rule.remove();
      return;
    }
    rule.selectors = rule.selectors.map(scopeSelector);
  });
  return root.toString();
}

function isDocumentShellSelector(selector) {
  return /^(?::root|html|body|#root)(?:\[data-surface-page=['"]true['"]\])?$/u.test(
    selector.trim(),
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
