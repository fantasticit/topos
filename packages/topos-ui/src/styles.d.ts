declare module '*.module.css' {
  const styles: Record<string, string>;
  export default styles;
}

/** 第三方包随附的样式表（副作用导入）。 */
declare module '@cloud/slide-preview-sdk/style.css';
declare module 'katex/dist/katex.min.css';

/** KaTeX 的「复制选区得 TeX 源码」扩展：只有副作用（注册 copy 监听），不导出任何东西。 */
declare module 'katex/contrib/copy-tex';
