declare module '*.module.css' {
  const styles: Record<string, string>;
  export default styles;
}

/*
 * 本包按源码路径引用 `@topos/ui`，因此要看到 UI 包按需加载的公式渲染依赖的模块声明：
 * KaTeX 样式表与「复制选区得源码」扩展都只有副作用、没有随附类型。
 */
declare module 'katex/dist/katex.min.css';
declare module 'katex/contrib/copy-tex';
