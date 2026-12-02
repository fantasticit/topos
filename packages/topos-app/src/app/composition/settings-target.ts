/** 旧设置入口迁入当前页面归属，调用方与搜索共用这一份映射。 */
export function settingsTargetOf(tab: string, section?: string): { tab: string; section?: string } {
  if (
    tab === 'model' &&
    section !== undefined &&
    ['auxiliary', 'favorites', 'title-generation', 'prompt-recommendation'].includes(section)
  ) {
    return { tab: 'auxiliary', ...(section === 'auxiliary' ? {} : { section }) };
  }
  if (tab === 'profile') {
    return { tab: 'usage', section: section ?? 'overview' };
  }
  if (tab === 'usage-history') {
    return { tab: 'usage', section: section ?? 'history' };
  }
  if (tab === 'usage') {
    return { tab, section: section ?? 'details' };
  }
  return { tab, ...(section === undefined ? {} : { section }) };
}

export function settingsSearchSection(tab: string, query: string): string | undefined {
  if (tab === 'auxiliary') {
    if (/标题/.test(query)) {
      return 'title-generation';
    }
    if (/下一步|推荐|建议/.test(query)) {
      return 'prompt-recommendation';
    }
    return /收藏/.test(query) ? 'favorites' : undefined;
  }
  if (tab !== 'usage') {
    return undefined;
  }
  if (!query.trim()) {
    return 'overview';
  }
  if (/历史|history/i.test(query)) {
    return 'history';
  }
  return /概览|profile/i.test(query) ? 'overview' : 'details';
}
