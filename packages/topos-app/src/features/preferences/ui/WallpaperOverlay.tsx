import { Button, ColorPicker, Slider } from 'antd';

import type { PreferenceAction } from '@/features/preferences/model/preferences-state.js';
import { type SkinComposition, type SkinManifest } from '@/shared/theme/skin.js';
import { type ColorScheme } from '@/shared/theme/theme.js';

import { useLiveOverlay, type OverlayDraft } from './use-live-overlay.js';
import styles from './theme-center.module.css';

/**
 * 「壁纸叠加」那一节：压在壁纸上的那层遮罩，与工作区面板压住壁纸的那一层。
 *
 * ## 为什么两档都叫「不透明度」，而不是「浓度」加「透明度」
 *
 * 初稿这三行是「遮罩颜色 / 遮罩浓度 / 面板透明度」。**第三行的方向反了**：前两行
 * 往右拖是「壁纸更淡、正文更清晰」，而「透明度」往右拖是「壁纸更多、正文更难读」。
 * 同一个面板里两个看起来同类的滑块，一个往右变好读、一个往右变难读，用户每调一次
 * 都要重新想一遍哪边是哪边。
 *
 * 改成两档同名同向之后：**两条都是「这一层压得多实」，往右都是正文更清晰**。
 * 用词也回到用户自己那一句（原话「设置 mask 和不透明度的控件」），以及设计工具里
 * 一直用的那个词，而且它与存下去的那个数**一比一**——界面上不做反转，就不会有
 * 「屏幕上 80%、盘上 0.2」这种只有读代码的人才知道的换算。
 *
 * ## 没有壁纸时整节不出现
 *
 * 遮罩与薄纱只在壁纸档下画得出来（`tokens.css` 的 `data-bg-image='on'`），
 * 没壁纸时拖到哪儿都一样——摆一个点了没反应的控件是本仓明令的坏法。
 */
export function WallpaperOverlaySection(props: {
  skin: SkinManifest;
  scheme: ColorScheme;
  dispatch: (action: PreferenceAction) => void;
}) {
  const overlay = useLiveOverlay(props.skin.heroComposition, props.scheme, (heroComposition) => {
    props.dispatch({
      type: 'skin',
      skin: composed(props.skin, heroComposition),
    });
  });
  if (!hasWallpaper(props.skin)) {
    return null;
  }
  return (
    <section data-theme-section="overlay" className={styles.section}>
      <h3 className={styles.heading}>壁纸叠加</h3>
      <div className={styles.panel}>
        <div className={styles.field} data-overlay-mask-color="true">
          <Label name="遮罩颜色" hint="叠加在壁纸之上的遮罩色。" />
          {/*
           * **不开透明度那一档**（`disabledAlpha`）：浓度另有一行，两处都能调同一件事
           * 的话，屏幕上那一层到底多实就没有一处说得清了。取色器交出的八位写法也过不了
           * 落盘那道闸（`heroCompositionProblem`），拒了之后用户看到的只是「存不下去」。
           */}
          <ColorPicker
            disabledAlpha
            showText
            format="hex"
            value={overlay.value.maskColor}
            aria-label="遮罩颜色"
            onChange={(color) => {
              overlay.preview({ maskColor: color.toHexString().toUpperCase() });
            }}
            onChangeComplete={(color) => {
              overlay.settle({ maskColor: color.toHexString().toUpperCase() });
            }}
          />
        </div>
        <OpacityField
          marker="data-overlay-mask-opacity"
          name="遮罩不透明度"
          hint="遮罩层的不透明度。"
          field="maskOpacity"
          value={overlay.value.maskOpacity}
          preview={overlay.preview}
          settle={overlay.settle}
        />
        <OpacityField
          marker="data-overlay-panel-opacity"
          name="面板不透明度"
          hint="工作区面板的不透明度。"
          field="panelOpacity"
          value={overlay.value.panelOpacity}
          preview={overlay.preview}
          settle={overlay.settle}
        />
        {/*
         * **「恢复默认」不再自带一行标题。** 那一行此前是「标签：恢复默认 / 按钮：
         * 恢复默认」，同一句话在同一行里出现两次——`rules/ux-design-principles.md`
         * 的「同一份内容同一时刻只出现一次」。留下的那句是事实（存在哪儿），
         * 不是对按钮的解释。
         */}
        {overlay.touched ? (
          <div className={styles.field} data-overlay-foot="true">
            <span className={styles.fieldHint}>设置随当前壁纸保存。</span>
            <Button data-overlay-reset="true" onClick={overlay.reset}>
              恢复默认
            </Button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function Label(props: { name: string; hint: string }) {
  return (
    <span className={styles.fieldText}>
      <span className={styles.fieldLabel}>{props.name}</span>
      <span className={styles.fieldHint}>{props.hint}</span>
    </span>
  );
}

/**
 * 一行滑块。**百分比只是屏幕上的刻度**，存下去的是 0 到 1 那个数——
 * 两边各自取整一次，拖出来的每一档都落在一个干净的百分点上。
 *
 * `onChange` 与 `onChangeComplete` 接的是两件事：前者是拖动中的每一帧（只预览），
 * 后者是松手（提交并落盘）。理由写在 `use-live-overlay.ts`。
 */
function OpacityField(props: {
  marker: string;
  name: string;
  hint: string;
  field: 'maskOpacity' | 'panelOpacity';
  value: number;
  preview: (patch: OverlayDraft) => void;
  settle: (patch: OverlayDraft) => void;
}) {
  const patch = (percent: number): OverlayDraft => ({ [props.field]: percent / 100 });
  return (
    <div className={styles.field} {...{ [props.marker]: 'true' }}>
      <Label name={props.name} hint={props.hint} />
      <div className={styles.slider}>
        <Slider
          min={0}
          max={100}
          step={1}
          value={Math.round(props.value * 100)}
          ariaLabelForHandle={props.name}
          tooltip={{ formatter: null }}
          className={styles.sliderTrack ?? ''}
          onChange={(percent: number) => {
            props.preview(patch(percent));
          }}
          onChangeComplete={(percent: number) => {
            props.settle(patch(percent));
          }}
        />
        {/*
         * 读数与滑块并排，**不用 tooltip**：tooltip 只在拖动时出现，而这一节的用处
         * 之一就是把上次调到哪儿一眼看完。宽度固定一档，数字变化时滑块不跟着抖。
         */}
        <span className={styles.sliderValue}>{Math.round(props.value * 100)}%</span>
      </div>
    </div>
  );
}

/** 内置材质与没有壁纸的主题都没有这一层可调，与 `applyAppearance` 那个分支同一条判据。 */
function hasWallpaper(skin: SkinManifest): boolean {
  return skin.origin !== 'native' && skin.hero !== null && skin.hero !== '';
}

/** 并回整份皮肤。**撤成一格不剩时连这个键一起去掉**，与「给了就写、没给就撤」同一条。 */
function composed(skin: SkinManifest, heroComposition: SkinComposition | undefined): SkinManifest {
  if (heroComposition !== undefined) {
    return { ...skin, heroComposition };
  }
  const rest: Record<string, unknown> = { ...skin };
  delete rest.heroComposition;
  return rest as unknown as SkinManifest;
}
