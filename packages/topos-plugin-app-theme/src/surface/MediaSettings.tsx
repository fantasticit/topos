import { Ban } from '@topos/ui/icons.js';
import { WallpaperVisibility } from './WallpaperVisibility.js';
import { SelectionCheck } from './SelectionCheck.js';
import { navigateAppearanceChoice } from './appearance-choice-navigation.js';
import './media-settings.css';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import {
  ActionButton,
  ChoiceStrip,
  DangerConfirmation,
  SettingsRow,
  ImagePlusIcon,
  RotateCcwIcon,
} from '@topos/ui/v6.js';
import type { MediaIndex } from '../media-types.js';
import { MediaImportDialog } from './MediaImportDialog.js';

interface Entry {
  readonly id: string;
  readonly title: string;
  readonly video: boolean;
  readonly removable: boolean;
}
interface MediaView extends MediaIndex {
  readonly bundled: readonly { id: string; title: string; mimeType: string }[];
}
export function MediaSettings(props: { client: PluginSurfaceClient }) {
  const [value, setValue] = useState<MediaView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<Entry | null>(null);
  const [reset, setReset] = useState(false);
  const epoch = useRef(0);
  const refresh = useCallback(async () => {
    const generation = ++epoch.current;
    const next = (await props.client.callControl('theme.media.list')) as MediaView;
    if (generation === epoch.current) {
      setValue(next);
    }
  }, [props.client]);
  useEffect(() => {
    let active = true;
    void refresh().catch(() => {
      if (active) {
        setError('背景目录暂时无法读取，请重试。');
      }
    });
    return () => {
      active = false;
    };
  }, [refresh]);
  const change = async (method: string, params = {}) => {
    setBusy(true);
    setError('');
    try {
      await props.client.callControl(method, params);
      await refresh();
    } catch (cause) {
      setError('背景设置未能保存，原来的选择保持不变。请重试。');
      throw cause;
    } finally {
      setBusy(false);
    }
  };
  const entries: Entry[] =
    value === null
      ? []
      : [
          ...value.bundled.map((entry) => ({
            id: entry.id,
            title: entry.title,
            video: entry.mimeType === 'video/mp4',
            removable: false,
          })),
          ...value.assets.map((entry) => ({
            id: entry.id,
            title: entry.displayName,
            video: entry.kind === 'video',
            removable: true,
          })),
        ];
  const selected = entries.find((entry) => entry.id === value?.selectedId);
  return (
    <>
      <section
        className="media-section"
        data-settings-section="background"
        tabIndex={-1}
        aria-label="壁纸"
      >
        <div className="section-heading">
          <h2>壁纸</h2>
          <div className="media-actions">
            <ActionButton emphasis="tool" onClick={() => setReset(true)}>
              <RotateCcwIcon size={14} aria-hidden />
              恢复默认
            </ActionButton>
          </div>
        </div>
        <div className="media-panel">
          {error ? (
            <div role="alert">
              {error}
              <ActionButton
                onClick={() =>
                  void refresh()
                    .then(() => setError(''))
                    .catch(() => setError('背景目录仍不可用，请重新打开应用后重试。'))
                }
              >
                重试
              </ActionButton>
            </div>
          ) : null}
          {value === null ? (
            <p role="status">正在读取背景目录…</p>
          ) : (
            <>
              <div
                className="media-grid"
                role="group"
                aria-label="壁纸选择"
                onKeyDown={(event) => navigateAppearanceChoice(event, 'button[data-media-choice]')}
              >
                <ActionButton
                  className="media-choice"
                  emphasis="tool"
                  data-media-choice
                  autoInsertSpace={false}
                  aria-pressed={value.selectedId === null}
                  disabled={busy}
                  onClick={() =>
                    void change('theme.media.select', { id: null }).catch(() => undefined)
                  }
                >
                  <span className="media-tile">
                    <span className="media-thumbnail">
                      <span className="media-blank" aria-hidden>
                        <Ban size={20} />
                      </span>
                      {value.selectedId === null ? <SelectionCheck /> : null}
                    </span>
                    <span className="media-name">无</span>
                  </span>
                </ActionButton>
                {entries.map((entry) => (
                  <MediaChoice
                    key={entry.id}
                    entry={entry}
                    client={props.client}
                    selected={entry.id === value.selectedId}
                    busy={busy}
                    onSelect={() =>
                      void change('theme.media.select', {
                        id: entry.id,
                        playback: value.playback,
                      }).catch(() => undefined)
                    }
                  />
                ))}
                <ActionButton
                  className="media-choice media-add"
                  emphasis="tool"
                  autoInsertSpace={false}
                  disabled={busy}
                  aria-label="导入壁纸"
                  onClick={() => setImporting(true)}
                >
                  <span className="media-tile">
                    <span className="media-thumbnail">
                      <span className="media-blank media-add-preview">
                        <ImagePlusIcon size={22} aria-hidden />
                      </span>
                    </span>
                    <span className="media-name">自定义壁纸</span>
                  </span>
                </ActionButton>
              </div>
              <div className="media-import-row">
                <ActionButton
                  className="media-remove-action"
                  aria-hidden={!selected?.removable}
                  danger
                  disabled={busy || !selected?.removable}
                  onClick={() => selected?.removable && setRemoving(selected)}
                >
                  移除壁纸
                </ActionButton>
                <p>
                  PNG、JPEG、WebP 图片最大 6 MiB，MP4 视频最大 100
                  MiB。仅保存在当前电脑；视频以静态封面预览。
                </p>
              </div>
              <WallpaperVisibility
                key={value.selectedId ?? 'none'}
                value={value}
                client={props.client}
                onChange={(composition) => change('theme.media.configure', { composition })}
              />
              {selected?.video ? (
                <SettingsRow
                  title="动态壁纸"
                  description="减少动态效果或窗口不可见时使用真实封面。播放失败时自动回退。"
                >
                  <ChoiceStrip
                    label="壁纸播放方式"
                    value={value.playback}
                    items={[
                      { id: 'static', label: '静态封面' },
                      { id: 'dynamic', label: '播放' },
                    ]}
                    onChange={(playback) =>
                      void change('theme.media.select', { id: value.selectedId, playback }).catch(
                        () => undefined,
                      )
                    }
                  />
                </SettingsRow>
              ) : null}
            </>
          )}
        </div>
      </section>
      <MediaImportDialog
        open={importing}
        client={props.client}
        onClose={() => setImporting(false)}
        onImported={refresh}
      />
      <DangerConfirmation
        open={reset}
        title="恢复背景默认设置？"
        onClose={() => setReset(false)}
        confirmLabel="恢复背景"
        onConfirm={() => change('theme.media.reset')}
      >
        <p>恢复为无壁纸。主题、字体和已导入文件保持不变。</p>
      </DangerConfirmation>
      <DangerConfirmation
        open={removing !== null}
        title="移除壁纸？"
        onClose={() => setRemoving(null)}
        confirmLabel="移除"
        onConfirm={() => change('theme.media.remove', { id: removing?.id })}
      >
        <p>移除“{removing?.title}”的本机副本。原始文件不受影响。</p>
      </DangerConfirmation>
    </>
  );
}
function MediaChoice(props: {
  entry: Entry;
  client: PluginSurfaceClient;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
}) {
  const [image, setImage] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void props.client
      .callControl(props.entry.removable ? 'theme.media.read' : 'theme.media.bundled.read', {
        id: props.entry.id,
        previewOnly: true,
      })
      .then((value) => {
        const data = value as { dataUrl: string; posterDataUrl?: string };
        if (active) {
          setImage(data.posterDataUrl ?? data.dataUrl);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [props.client, props.entry.id, props.entry.removable]);
  return (
    <ActionButton
      className="media-choice"
      emphasis="tool"
      data-media-choice
      autoInsertSpace={false}
      aria-pressed={props.selected}
      disabled={props.busy}
      onClick={props.onSelect}
    >
      <span className="media-tile">
        <span className="media-thumbnail">
          {image && !failed ? (
            <img alt="" src={image} onError={() => setFailed(true)} />
          ) : (
            <span className="media-blank">{failed ? '预览不可用' : '正在加载'}</span>
          )}
          {props.selected ? <SelectionCheck /> : null}
          {props.entry.video ? <small className="media-kind">视频</small> : null}
        </span>
        <span className="media-caption">
          <span className="media-name" title={props.entry.title}>
            {props.entry.title}
          </span>
        </span>
      </span>
    </ActionButton>
  );
}
