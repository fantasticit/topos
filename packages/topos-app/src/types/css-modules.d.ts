declare module '*.module.css' {
  const classes: { readonly [key: string]: string };
  export default classes;
}

declare module 'streamdown/styles.css';

declare module '*.css';

declare module '*.png' {
  const source: string;
  export default source;
}

declare module '*.svg' {
  const source: string;
  export default source;
}
