import { ENGLISH } from './messages.js';
export type InterfaceLocale = 'zh-CN' | 'en';
export function interfaceLocale(): InterfaceLocale {
  return typeof document !== 'undefined' &&
    document.documentElement.lang.toLowerCase().startsWith('en')
    ? 'en'
    : 'zh-CN';
}
/** 缺少翻译时保留原有简体中文，不向用户显示内部资源键。 */
export function t(chinese: string): string {
  return interfaceLocale() === 'en' ? (ENGLISH[chinese] ?? chinese) : chinese;
}
export function subscribeLocale(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
  return () => observer.disconnect();
}
