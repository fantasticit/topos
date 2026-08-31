/** 仅广播失效信号；值必须经插件自己的控制面重新读取。 */
export interface UiConfiguration {
  subscribe(namespace: string, listener: () => void): () => void;
}
