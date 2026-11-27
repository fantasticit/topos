import { ENGLISH } from './messages.js';
export type InterfaceLocale = 'zh-CN' | 'en';
/** 只登记已覆盖全部用户界面的语言；系统或旧偏好不能启用部分翻译。 */
export const SUPPORTED_INTERFACE_LOCALES: readonly InterfaceLocale[] = ['zh-CN'];
export function resolveInterfaceLocale(requested: unknown): InterfaceLocale {
  return SUPPORTED_INTERFACE_LOCALES.find((locale) => locale === requested) ?? 'zh-CN';
}
export function interfaceLocale(): InterfaceLocale {
  return resolveInterfaceLocale(
    typeof document === 'undefined' ? undefined : document.documentElement.lang,
  );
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
