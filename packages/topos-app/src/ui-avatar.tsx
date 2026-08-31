import { useEffect, useState } from 'react';
import { createUiReactRoot as createRoot } from '@topos/ui-extension/react';
import type { UiAvatar, UiAvatarInput, UiCatalog } from '@topos/ui-extension';
import { AgentIcon } from './AgentIcon.js';
import { iconKeyOf } from './agent-identity.js';

const requests = new WeakMap<UiCatalog, Map<string, ReturnType<UiCatalog['query']>>>();
function queryAvatar(catalog: UiCatalog, params: Readonly<Record<string, unknown>>) {
  let cache = requests.get(catalog);
  if (cache === undefined) {
    cache = new Map();
    requests.set(catalog, cache);
  }
  const key = JSON.stringify(params);
  const existing = cache.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const pending = catalog.query('avatar', params);
  cache.set(key, pending);
  void pending.catch(() => cache?.delete(key));
  return pending;
}

function urlOf(items: unknown): string | undefined {
  if (typeof items !== 'object' || items === null || !('url' in items)) {
    return undefined;
  }
  return typeof items.url === 'string' &&
    /^data:image\/(?:png|jpeg|gif|webp);base64,/u.test(items.url)
    ? items.url
    : undefined;
}

function Avatar(props: { input: UiAvatarInput; catalog: UiCatalog | undefined }) {
  const [url, setUrl] = useState<string>();
  const { agent, reference, icon, tone, size = 16 } = props.input;
  const { catalog } = props;
  const owner = reference?.owner;
  const id = reference?.id;
  const path = reference?.path;
  useEffect(() => {
    let current = true;
    setUrl(undefined);
    if (catalog !== undefined && (agent !== undefined || id !== undefined)) {
      void queryAvatar(catalog, {
        ...(agent === undefined ? {} : { agent }),
        ...(id === undefined ? {} : { reference: { owner, id, path } }),
      }).then(
        (providers) => {
          if (current) {
            setUrl(
              providers
                .filter((provider) => owner === undefined || provider.owner === owner)
                .map((provider) => urlOf(provider.items))
                .find((found) => found !== undefined),
            );
          }
        },
        () => {
          if (current) {
            setUrl(undefined);
          }
        },
      );
    }
    return () => {
      current = false;
    };
  }, [catalog, agent, owner, id, path]);
  return (
    <span
      data-agent-avatar={url === undefined ? 'icon' : 'image'}
      data-tone={tone}
      aria-hidden="true"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 'inherit',
        overflow: 'hidden',
        ...(props.input.fill === true ? { width: '100%', height: '100%' } : {}),
      }}
    >
      {url === undefined ? (
        <AgentIcon icon={iconKeyOf(icon)} size={size} />
      ) : (
        <img
          src={url}
          alt=""
          width={props.input.fill === true ? undefined : size}
          height={props.input.fill === true ? undefined : size}
          style={{
            objectFit: 'cover',
            borderRadius: 'inherit',
            ...(props.input.fill === true ? { width: '100%', height: '100%' } : {}),
          }}
          onError={() => setUrl(undefined)}
        />
      )}
    </span>
  );
}

/** 图片资源由公开目录提供，宿主不认识专家包或某个插件的私有控制方法。 */
export function createUiAvatar(catalog: UiCatalog | undefined): UiAvatar {
  return {
    mount(container, input) {
      const root = createRoot(container);
      let disposed = false;
      const update = (value: UiAvatarInput): void => {
        if (disposed) {
          throw new Error('头像控件已释放');
        }
        root.render(<Avatar input={value} catalog={catalog} />);
      };
      update(input);
      return {
        update,
        dispose() {
          if (!disposed) {
            disposed = true;
            root.unmount();
          }
        },
      };
    },
  };
}
