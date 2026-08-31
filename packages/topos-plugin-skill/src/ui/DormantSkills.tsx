import { Alert, Button } from 'antd';
import { useEffect, useState } from 'react';
import type { UiCatalogProvider, UiServices } from '@topos/ui-extension';
import { owner } from './skill-controller.js';
import styles from './app-panes.module.css';

function providerWithSkills(providers: readonly UiCatalogProvider[]): string | undefined {
  return providers.find(({ items }) => {
    if (typeof items !== 'object' || items === null) {
      return false;
    }
    return Object.values(items).some(
      (group: unknown) =>
        Array.isArray(group) &&
        group.some(
          (item: unknown) =>
            typeof item === 'object' &&
            item !== null &&
            'skills' in item &&
            Array.isArray(item.skills) &&
            item.skills.length > 0,
        ),
    );
  })?.owner;
}

export function DormantSkills(props: { services: UiServices; workspaceId: string }) {
  const [count, setCount] = useState(0);
  const [provider, setProvider] = useState<string>();
  const [error, setError] = useState('');
  const { control, catalog, navigation } = props.services;
  useEffect(() => {
    let active = true;
    setCount(0);
    setProvider(undefined);
    setError('');
    const params = props.workspaceId === '' ? {} : { workspaceId: props.workspaceId };
    void control
      ?.call(`${owner}.dormant`, params)
      .then(async (raw) => {
        if (!active) {
          return;
        }
        if (
          typeof raw !== 'object' ||
          raw === null ||
          !('count' in raw) ||
          typeof raw.count !== 'number' ||
          !Number.isSafeInteger(raw.count) ||
          raw.count < 0
        ) {
          return;
        }
        setCount(raw.count);
        if (raw.count === 0 || catalog === undefined) {
          return;
        }
        const providers = await catalog.query('summons', params);
        if (active) {
          setProvider(providerWithSkills(providers));
        }
      })
      .catch((failure: unknown) => {
        if (active) {
          setError(String(failure));
        }
      });
    return () => {
      active = false;
    };
  }, [control, catalog, props.workspaceId]);
  const open = (): void => {
    try {
      if (provider === undefined || navigation?.openOwner === undefined) {
        throw new Error('技能提供者没有可用的管理页面。请确认相应插件已启用后重试。');
      }
      navigation.openOwner(provider);
    } catch (failure) {
      setError(String(failure));
    }
  };
  return (
    <>
      {count === 0 ? null : (
        <div data-dormant-skills={count} className={styles.dormantSkills}>
          <span>另有 {count} 个技能由已安装的专家或团队提供，选择相应能力后可用。</span>
          <Button type="link" data-dormant-skills-open="true" onClick={open}>
            查看提供者
          </Button>
        </div>
      )}
      {error === '' ? null : <Alert type="error" data-dormant-error="true" title={error} />}
    </>
  );
}
