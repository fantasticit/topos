/** 临时仓库不能继承调用者 Git 钩子绑定的仓库、索引或配置位置。 */
export function gitTestEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^GIT_/iu.test(key)));
}
