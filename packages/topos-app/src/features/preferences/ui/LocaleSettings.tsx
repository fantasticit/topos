import { t, interfaceLocale, subscribeLocale } from '@/shared/i18n/locale.js';
import { Select, Spin } from 'antd';
import { useEffect, useSyncExternalStore } from 'react';
import { SettingsGroup, SettingsRow } from '@topos/ui/v6.js';
import {
  usePreferenceResource,
  type PreferenceCall,
} from '../application/use-preference-resource.js';
interface LocalePreferences {
  revision: number;
  requested: 'system' | 'zh-CN' | 'en';
  effectiveLocale: 'zh-CN' | 'en';
}
export function LocaleSettings(props: { call: PreferenceCall; visible: boolean }) {
  useSyncExternalStore(subscribeLocale, interfaceLocale, () => 'zh-CN' as const);
  const resource = usePreferenceResource<LocalePreferences>(
    props.call,
    'locale.preferences.get',
    {},
    props.visible,
  );
  useEffect(() => {
    if (resource.value) {
      document.documentElement.lang = resource.value.effectiveLocale;
    }
  }, [resource.value]);
  return (
    <SettingsGroup title={t('语言与区域')}>
      <SettingsRow
        title={t('显示语言')}
        description="与回答语言分别保存；未提供翻译的界面继续使用简体中文。"
      >
        <Select
          aria-label={t('显示语言')}
          value={resource.value?.requested ?? 'system'}
          disabled={!resource.value || resource.saving}
          options={[
            { value: 'system', label: t('跟随系统') },
            { value: 'zh-CN', label: t('简体中文') },
            { value: 'en', label: 'English' },
          ]}
          onChange={(requested) =>
            void resource
              .execute(() =>
                props.call('locale.preferences.set', {
                  requested,
                  expectedRevision: resource.value!.revision,
                }),
              )
              .catch(() => undefined)
          }
        />
      </SettingsRow>
      {resource.loading ? <Spin /> : null}
      {resource.error ? <p role="alert">{resource.error}</p> : null}
    </SettingsGroup>
  );
}
