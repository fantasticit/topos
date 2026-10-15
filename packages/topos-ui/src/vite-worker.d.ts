/** 构建方（App / 插件界面的 vite）认得的 `?worker` 导入；本包只做类型检查，不打包。 */
declare module '*?worker' {
  const WorkerConstructor: new () => Worker;
  export default WorkerConstructor;
}
