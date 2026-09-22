import { Button, Card, Input, Segmented, Select, Switch, Upload } from 'antd';
import { Check, ImageSquare, Trash } from '@phosphor-icons/react';
import type { CSSProperties } from 'react';

import type { PreferenceAction } from '@/features/preferences/model/preferences-state.js';
import { type Appearance } from '@/shared/theme/appearance-types.js';
import {
  CODE_SIZE_STEPS,
  TYPE_SIZE_STEPS,
  skinFromImageFile,
  snapCodeSize,
  snapTypeSize,
} from '@/shared/theme/appearance.js';
import {
  NATIVE_SKIN,
  NATIVE_STYLES,
  nativeStyleKey,
  type SkinManifest,
} from '../../../shared/theme/skin.js';
import { type ColorScheme } from '../../../shared/theme/theme.js';
import { useCommittedText } from './use-committed-text.js';
import { useLazySkinPreview } from './use-lazy-skin-preview.js';
import { WallpaperOverlaySection } from './WallpaperOverlay.js';
import styles from './theme-center.module.css';

/**
 * 外观页。三节：**主题 → 样式 → 偏好**。
 *
 * ## 摆什么由「有没有那个状态」决定，不由参考图决定
 *
 * 这一页照着一份参考设计重做过版式（迷你窗口预览卡 + 行式设置面板）。**但只搬版式，
 * 不搬条目**：参考图里的强调色、背景/前景色值、半透明侧边栏、对比度、减少动态效果、
 * 代码字号、差异标记，本产品**一个都没有对应的状态**（`Appearance` 只有 `font`、
 * `typeSize`、`skin`，`scheme` 只有亮/暗两档）。
 *
 * 照搬会得到一排点了没反应的控件，而那是本仓明令的坏法。同理，主题那一节**没有
 * 「系统」档**——`AppearanceSnapshot['scheme']` 是 `'light' | 'dark'`，跟随系统需要
 * 新增一档状态与持久化，那是一次功能决定，不该由一次改版顺手塞进来。
 */
export function ThemeCenter(props: {
  scheme: ColorScheme;
  font: Appearance['font'];
  typeSize: Appearance['typeSize'];
  monoFont: Appearance['monoFont'];
  codeSize: Appearance['codeSize'];
  motion: Appearance['motion'];
  fontSmoothing: Appearance['fontSmoothing'];
  skin: SkinManifest;
  skins: readonly SkinManifest[];
  dispatch: (action: PreferenceAction) => void;
}) {
  return (
    <div data-theme-center="true" className={styles.center}>
      <section data-theme-section="scheme" className={styles.section}>
        <h3 className={styles.heading}>主题</h3>
        <div className={styles.schemeGrid}>
          <SchemeCard scheme="light" current={props.scheme} dispatch={props.dispatch} />
          <SchemeCard scheme="dark" current={props.scheme} dispatch={props.dispatch} />
        </div>
      </section>
      <section data-theme-section="skins" className={styles.section}>
        <h3 className={styles.heading}>样式</h3>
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
      {/*
       * **壁纸叠加排在样式与偏好之间**：它调的是刚在上面那一格挑好的那张壁纸，
       * 紧挨着它才说得清「这一节管的是哪一张图」。没有壁纸时整节不出现。
       */}
      <WallpaperOverlaySection skin={props.skin} scheme={props.scheme} dispatch={props.dispatch} />
      <TypeSection
        font={props.font}
        typeSize={props.typeSize}
        monoFont={props.monoFont}
        codeSize={props.codeSize}
        motion={props.motion}
        fontSmoothing={props.fontSmoothing}
        dispatch={props.dispatch}
      />
    </div>
  );
}

/** 亮/暗两档各一张**迷你窗口**：左侧栏、顶栏、正文三块，按那一档的配色画。 */
const SCHEME_CARDS: readonly { readonly scheme: ColorScheme; readonly name: string }[] = [
  { scheme: 'light', name: '浅色' },
  { scheme: 'dark', name: '深色' },
];

function SchemeCard(props: {
  scheme: ColorScheme;
  current: ColorScheme;
  dispatch: (action: PreferenceAction) => void;
}) {
  const active = props.current === props.scheme;
  const name = SCHEME_CARDS.find((entry) => entry.scheme === props.scheme)?.name ?? '';
  return (
    <div className={styles.schemeCard}>
      {/*
       * 可点的是**预览那一块**，名字在它外面——与参考设计一致，也顺带绕开了本仓那条
       * 「界面源码不再手写 button」的门禁（`chrome-button.test.tsx`）：第一版这里是个
       * 原生 `<button>` 包着预览与名字，当场被拦下。
       */}
      <Button
        type="text"
        htmlType="button"
        data-scheme-option={props.scheme}
        data-active={String(active)}
        className={styles.schemePick ?? ''}
        aria-pressed={active}
        aria-label={name}
        onClick={() => {
          props.dispatch({ type: 'scheme', scheme: props.scheme });
        }}
      >
        {/*
         * 预览是**画出来的缩略窗口**，不是一块色板：一块纯色说不出"侧栏比正文深一档"
         * 这件事，而那正是两档之间真正的差别所在。三块 + 三条假文字就够了，再细一层
         * 只会变成一张需要维护的插图。
         */}
        <span className={styles.schemePreview} data-scheme-preview={props.scheme} aria-hidden>
          <span className={styles.schemeSide} />
          <span className={styles.schemeBody}>
            <span className={styles.schemeBar} />
            <span className={styles.schemeCardlet}>
              <i />
              <i />
              <i />
            </span>
          </span>
        </span>
      </Button>
      <span className={styles.schemeName}>
        {name}
        {active ? <Check size={12} weight="bold" /> : null}
      </span>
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
      {...(active ? { 'data-current-skin': props.skin.id } : {})}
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
  const preview = useLazySkinPreview(props.skin.id, props.skin.hero !== null);
  return (
    <div className={styles.card}>
      <Card
        size="small"
        hoverable
        data-skin-option={props.skin.id}
        data-active={String(props.active)}
        {...(props.active ? { 'data-current-skin': props.skin.id } : {})}
        className={styles.pick ?? ''}
        styles={{ body: { padding: 0 } }}
        onClick={() => {
          props.dispatch({ type: 'skin', skin: props.skin });
        }}
      >
        <span
          data-skin-preview={props.skin.id}
          ref={preview.ref}
          className={styles.preview}
          style={preview.visible ? previewStyle(props.skin) : undefined}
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
          icon={<Trash size={14} />}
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
          <ImageSquare size={18} />
          <span>从图片创建</span>
        </span>
      </Upload>
    </div>
  );
}

/**
 * 偏好那一节。**行式**：左边一个标签加一句说明，右边一个控件，行与行之间一条细线。
 *
 * 这一节此前是 `Form layout="vertical"` 加一条带刻度的滑块——标签在控件**上方**，
 * 一行只放得下一件事，两个设置就占满一屏。行式把「这是什么」与「现在是什么」摆进
 * 同一条水平线，扫一眼就读得完，也是 macOS 设置窗一直的形态。
 */
function TypeSection(props: {
  font: Appearance['font'];
  typeSize: Appearance['typeSize'];
  monoFont: Appearance['monoFont'];
  codeSize: Appearance['codeSize'];
  motion: Appearance['motion'];
  fontSmoothing: Appearance['fontSmoothing'];
  dispatch: (action: PreferenceAction) => void;
}) {
  const snapped = snapTypeSize(props.typeSize);
  /*
   * **字体那两格敲完才生效**（回车或失焦），不随按键走。理由写在
   * `use-committed-text.ts`：半截的 font-family 串写进 `:root` 只会让整页塌到
   * 后备字体再弹回来，而每一次按键还要往盘上推一次设置。
   */
  const fontField = useCommittedText(props.font, (font) => {
    props.dispatch({ type: 'appearance', appearance: { font } });
  });
  const monoField = useCommittedText(props.monoFont, (monoFont) => {
    props.dispatch({ type: 'appearance', appearance: { monoFont } });
  });
  return (
    <section data-theme-section="type" className={styles.section}>
      <h3 className={styles.heading}>偏好</h3>
      <div className={styles.panel}>
        <div className={styles.field}>
          <span className={styles.fieldText}>
            <span className={styles.fieldLabel}>界面字体</span>
            <span className={styles.fieldHint}>
              CSS font-family，多个字体以逗号分隔，靠后的作为后备。
            </span>
          </span>
          <Input data-appearance-font="true" className={styles.fieldInput ?? ''} {...fontField} />
        </div>
        <div className={styles.field} data-appearance-size="true">
          <span className={styles.fieldText}>
            <span className={styles.fieldLabel}>界面字号</span>
            <span className={styles.fieldHint}>整页界面的基准字号，正文与控件一起缩放。</span>
          </span>
          {/*
           * **档位是枚举不是连续值**（`TYPE_SIZE_STEPS`），所以给的是一个下拉而不是
           * 一个数字输入框：数字框会让人以为 13 与 19 也成立，而它们会被就近吸附走——
           * 用户输了一个数、界面变成另一个数，没有任何一处解释得了。
           */}
          <Select
            className={styles.fieldSelect ?? ''}
            value={snapped}
            aria-label="界面字号"
            onChange={(typeSize: number) => {
              props.dispatch({ type: 'appearance', appearance: { typeSize } });
            }}
            options={TYPE_SIZE_STEPS.map((step) => ({
              value: step,
              label: `${String(step)} px${typeSizeNote(step)}`,
            }))}
          />
        </div>
        <div className={styles.field}>
          <span className={styles.fieldText}>
            <span className={styles.fieldLabel}>代码字体</span>
            <span className={styles.fieldHint}>
              代码块、路径与时刻用的等宽字体。留空即用主题或系统自带的那一套。
            </span>
          </span>
          <Input data-appearance-mono="true" className={styles.fieldInput ?? ''} {...monoField} />
        </div>
        <div className={styles.field} data-appearance-code-size="true">
          <span className={styles.fieldText}>
            <span className={styles.fieldLabel}>代码字号</span>
            <span className={styles.fieldHint}>只影响代码块与差异视图，界面其余部分不跟着变。</span>
          </span>
          <Select
            className={styles.fieldSelect ?? ''}
            value={snapCodeSize(props.codeSize)}
            aria-label="代码字号"
            onChange={(codeSize: number) => {
              props.dispatch({ type: 'appearance', appearance: { codeSize } });
            }}
            options={CODE_SIZE_STEPS.map((step) => ({
              value: step,
              label: `${String(step)} px`,
            }))}
          />
        </div>
        <div className={styles.field} data-appearance-motion="true">
          <span className={styles.fieldText}>
            <span className={styles.fieldLabel}>减少动态效果</span>
            {/*
             * **只有两档，而且第二档的措辞是"始终"而不是"开启"。**
             *
             * 系统级的 `prefers-reduced-motion` 从 CSS 里关不掉，所以没有"强制保留动画"
             * 那一档。摆一个点了不生效的第三档，比少一档糟得多。
             */}
            <span className={styles.fieldHint}>
              跟随系统的辅助功能设置，或在此处始终减少动画与过渡。
            </span>
          </span>
          <Segmented
            value={props.motion}
            aria-label="减少动态效果"
            onChange={(motion) => {
              props.dispatch({
                type: 'appearance',
                appearance: { motion: motion as Appearance['motion'] },
              });
            }}
            options={[
              { value: 'system', label: '跟随系统' },
              { value: 'reduce', label: '始终减少' },
            ]}
          />
        </div>
        <div className={styles.field} data-appearance-font-smoothing="true">
          <span className={styles.fieldText}>
            <span className={styles.fieldLabel}>字体平滑</span>
            <span className={styles.fieldHint}>
              使用 macOS 原生抗锯齿。关掉之后字重看起来更实一些。
            </span>
          </span>
          <Switch
            checked={props.fontSmoothing}
            aria-label="字体平滑"
            onChange={(fontSmoothing) => {
              props.dispatch({ type: 'appearance', appearance: { fontSmoothing } });
            }}
          />
        </div>
      </div>
    </section>
  );
}

/** 只给两头与缺省加一句人话，中间那几档不加——每一档都注释等于没注释。 */
function typeSizeNote(step: number): string {
  if (step === TYPE_SIZE_STEPS[0]) {
    return '（最小）';
  }
  if (step === TYPE_SIZE_STEPS[1]) {
    return '（默认）';
  }
  if (step === TYPE_SIZE_STEPS[TYPE_SIZE_STEPS.length - 1]) {
    return '（最大）';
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

/*
 * **每套皮肤只拼一次。** 用户上传的主图是整张图片的 data URL（几 MB），设置浮层开着时
 * 这一页随根组件每帧重渲，每张卡每帧都拼一遍那串字符串、再交给样式系统比对。皮肤对象
 * 在清单里身份稳定，按它记住；清单一换，旧的这一格跟着回收。
 */
const PREVIEW_STYLES = new WeakMap<SkinManifest, CSSProperties>();

function previewStyle(skin: SkinManifest): CSSProperties | undefined {
  if (skin.hero === null) {
    return undefined;
  }
  const cached = PREVIEW_STYLES.get(skin);
  if (cached !== undefined) {
    return cached;
  }
  const style = { backgroundImage: `url("${skin.hero}")` };
  PREVIEW_STYLES.set(skin, style);
  return style;
}
