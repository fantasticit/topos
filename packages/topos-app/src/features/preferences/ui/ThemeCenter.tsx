import { Button, Card, Form, Input, Slider, Upload } from 'antd';
import { Check, ImagePlus, Moon, Sun, Trash2 } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';

import type { PreferenceAction } from '@/features/preferences/model/preferences-state.js';
import { type Appearance } from '@/shared/theme/appearance-types.js';
import { TYPE_SIZE_STEPS, skinFromImageFile, snapTypeSize } from '@/shared/theme/appearance.js';
import {
  NATIVE_SKIN,
  NATIVE_STYLES,
  nativeStyleKey,
  type SkinManifest,
} from '../../../shared/theme/skin.js';
import { contrastPair, nextScheme, type ColorScheme } from '../../../shared/theme/theme.js';
import styles from './theme-center.module.css';

export function ThemeCenter(props: {
  scheme: ColorScheme;
  font: Appearance['font'];
  typeSize: Appearance['typeSize'];
  skin: SkinManifest;
  skins: readonly SkinManifest[];
  dispatch: (action: PreferenceAction) => void;
}) {
  return (
    <div data-theme-center="true" className={styles.center}>
      <SchemeRow scheme={props.scheme} dispatch={props.dispatch} />
      <CurrentHero skin={props.skin} dispatch={props.dispatch} />
      <section data-theme-section="skins" className={styles.section}>
        <h3 className={styles.heading}>主题</h3>
        <div className={styles.grid}>
          <NativeCard skin={props.skin} dispatch={props.dispatch} />
          {props.skins.map((skin) => (
            <SkinCard
              key={skin.id}
              skin={skin}
              active={props.skin.id === skin.id}
              dispatch={props.dispatch}
            />
          ))}
          <UploadCard scheme={props.scheme} dispatch={props.dispatch} />
        </div>
      </section>
      <TypeSection font={props.font} typeSize={props.typeSize} dispatch={props.dispatch} />
    </div>
  );
}

function SchemeRow(props: { scheme: ColorScheme; dispatch: (action: PreferenceAction) => void }) {
  const dark = props.scheme === 'dark';
  return (
    <div className={styles.row}>
      <div>
        <div className={styles.rowTitle}>颜色模式</div>
        <p className={styles.rowHint}>在亮色与暗色之间切换整页界面。</p>
      </div>
      <Button
        data-scheme-toggle="true"
        icon={dark ? <Sun size={14} /> : <Moon size={14} />}
        onClick={() => {
          props.dispatch({ type: 'scheme', scheme: nextScheme(props.scheme) });
        }}
      >
        {dark ? '亮色' : '暗色'}
      </Button>
      <span data-contrast={contrastPair(props.scheme).foreground} hidden />
    </div>
  );
}

function CurrentHero(props: { skin: SkinManifest; dispatch: (action: PreferenceAction) => void }) {
  return (
    <div data-current-skin={props.skin.id} className={styles.hero} style={previewStyle(props.skin)}>
      <div className={styles.heroMeta}>
        <span className={styles.heroName}>{props.skin.name}</span>
        <NativeStyleSwitch currentId={props.skin.id} dispatch={props.dispatch} />
      </div>
    </div>
  );
}

function NativeCard(props: { skin: SkinManifest; dispatch: (action: PreferenceAction) => void }) {
  const active = props.skin.origin === 'native';
  return (
    <Card
      size="small"
      hoverable
      className={styles.nativeCard ?? ''}
      data-skin-option="native"
      data-active={String(active)}
      styles={{ body: { padding: 0 } }}
      onClick={() => {
        props.dispatch({ type: 'skin', skin: NATIVE_SKIN });
      }}
    >
      <span
        data-skin-preview="native"
        className={styles.preview}
        style={active ? { background: props.skin.colors.surface } : undefined}
        aria-hidden
      />
      <div className={styles.nativeBar}>
        <span className={styles.name}>原生</span>
        <NativeStyleSwitch currentId={props.skin.id} dispatch={props.dispatch} />
      </div>
    </Card>
  );
}

function SkinCard(props: {
  skin: SkinManifest;
  active: boolean;
  dispatch: (action: PreferenceAction) => void;
}) {
  return (
    <div className={styles.card}>
      <Card
        size="small"
        hoverable
        data-skin-option={props.skin.id}
        data-active={String(props.active)}
        className={styles.pick ?? ''}
        styles={{ body: { padding: 0 } }}
        onClick={() => {
          props.dispatch({ type: 'skin', skin: props.skin });
        }}
      >
        <span
          data-skin-preview={props.skin.id}
          className={styles.preview}
          style={previewStyle(props.skin)}
          aria-hidden
        />
        <span className={styles.meta}>
          <span className={styles.name}>{props.skin.name}</span>
          {props.active ? (
            <span className={styles.using}>
              <Check size={12} />
              使用中
            </span>
          ) : null}
        </span>
      </Card>
      {props.skin.origin === 'user' ? (
        <Button
          type="text"
          size="small"
          className={styles.forget ?? ''}
          data-forget-skin={props.skin.id}
          aria-label="删除主题"
          icon={<Trash2 size={14} />}
          onClick={() => {
            props.dispatch({ type: 'forget-skin', id: props.skin.id });
          }}
        />
      ) : null}
    </div>
  );
}

function UploadCard(props: { scheme: ColorScheme; dispatch: (action: PreferenceAction) => void }) {
  return (
    <div data-appearance-bg-image="true" className={styles.upload}>
      <Upload
        accept="image/*"
        maxCount={1}
        showUploadList={false}
        beforeUpload={(file) => {
          void skinFromImageFile(file, props.scheme).then((skin) => {
            if (skin !== undefined) {
              props.dispatch({ type: 'skin', skin });
            }
          });
          return false;
        }}
      >
        <span className={styles.uploadHit}>
          <ImagePlus size={18} />
          <span>从图片创建</span>
        </span>
      </Upload>
    </div>
  );
}

function TypeSection(props: {
  font: Appearance['font'];
  typeSize: Appearance['typeSize'];
  dispatch: (action: PreferenceAction) => void;
}) {
  return (
    <section data-theme-section="type" className={styles.section}>
      <h3 className={styles.heading}>文字</h3>
      <Form layout="vertical" className={styles.type ?? ''}>
        <Form.Item
          label="全局文字字体"
          extra="CSS font-family，多个字体以逗号分隔，靠后的作为后备。"
        >
          <Input
            data-appearance-font="true"
            value={props.font}
            onChange={(event) => {
              props.dispatch({ type: 'appearance', appearance: { font: event.target.value } });
            }}
          />
        </Form.Item>
      </Form>
      <TypeSizeCard typeSize={props.typeSize} dispatch={props.dispatch} />
    </section>
  );
}

function TypeSizeCard(props: {
  typeSize: Appearance['typeSize'];
  dispatch: (action: PreferenceAction) => void;
}) {
  const snapped = snapTypeSize(props.typeSize);
  const index = TYPE_SIZE_STEPS.findIndex((step) => step === snapped);
  return (
    <div data-appearance-size="true" className={styles.sizeCard}>
      <div id="type-size-title" className={styles.sizeTitle}>
        字体大小
      </div>
      <div className={styles.sizeRule} />
      <Slider
        className={styles.sizeSlider ?? ''}
        min={0}
        max={TYPE_SIZE_STEPS.length - 1}
        step={1}
        included={false}
        tooltip={{ open: false }}
        marks={typeSizeMarks((typeSize) => {
          props.dispatch({ type: 'appearance', appearance: { typeSize } });
        })}
        value={index < 0 ? 1 : index}
        aria-labelledby="type-size-title"
        onChange={(next) => {
          const typeSize = TYPE_SIZE_STEPS[next];
          if (typeSize !== undefined) {
            props.dispatch({ type: 'appearance', appearance: { typeSize } });
          }
        }}
      />
    </div>
  );
}

function typeSizeMarks(onPick: (typeSize: number) => void): Record<number, ReactNode> {
  return Object.fromEntries(
    TYPE_SIZE_STEPS.map((typeSize, index) => [
      index,
      <span
        key={typeSize}
        data-type-size-step={typeSize}
        className={namedTypeSizeMark(index) ? styles.sizeMark : styles.sizeTick}
        onClick={() => {
          onPick(typeSize);
        }}
      >
        {typeSizeMarkLabel(index)}
      </span>,
    ]),
  );
}

function namedTypeSizeMark(index: number): boolean {
  return index === 0 || index === 1 || index === TYPE_SIZE_STEPS.length - 1;
}

function typeSizeMarkLabel(index: number): string {
  if (index === 0) {
    return '小';
  }
  if (index === 1) {
    return '默认';
  }
  if (index === TYPE_SIZE_STEPS.length - 1) {
    return '大';
  }
  return '';
}

function NativeStyleSwitch(props: {
  currentId: string;
  dispatch: (action: PreferenceAction) => void;
}) {
  return (
    <span className={styles.swatches}>
      {NATIVE_STYLES.map((style) => (
        <Button
          key={style.id}
          type="text"
          shape="circle"
          size="small"
          className={styles.styleDot ?? ''}
          data-native-style={nativeStyleKey(style)}
          data-active={String(props.currentId === style.id)}
          aria-label={style.name}
          styles={{
            root: { width: 16, height: 16, minWidth: 16, padding: 0, borderRadius: 999 },
          }}
          style={{ background: style.colors.accent }}
          onClick={(event) => {
            event.stopPropagation();
            props.dispatch({ type: 'skin', skin: style });
          }}
        />
      ))}
    </span>
  );
}

function previewStyle(skin: SkinManifest): CSSProperties | undefined {
  if (skin.hero === null) {
    return undefined;
  }
  return { backgroundImage: `url("${skin.hero}")` };
}
