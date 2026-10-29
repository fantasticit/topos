declare module '*.module.css' {
  const styles: Record<string, string>;
  export default styles;
}

/** 第三方包随附的样式表（副作用导入）。 */
declare module '@cloud/slide-preview-sdk/style.css';
