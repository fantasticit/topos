import {
  Button as AntButton,
  Checkbox as AntCheckbox,
  Input as AntInput,
  Progress as AntProgress,
  Slider as AntSlider,
  Switch as AntSwitch,
} from 'antd';
import { forwardRef, type ComponentProps, type ComponentRef } from 'react';

import { Artwork, ControlFrame } from './artwork.js';
import { useIllustratedControls } from './state.js';
import './controls.css';

const ButtonView = forwardRef<ComponentRef<typeof AntButton>, ComponentProps<typeof AntButton>>(
  (props, ref) => {
    const enabled = useIllustratedControls();
    const illustrated =
      enabled &&
      props.type === 'primary' &&
      props.icon === undefined &&
      props.size !== 'small' &&
      !props.loading;
    return (
      <AntButton
        {...props}
        ref={ref}
        {...(illustrated
          ? {
              icon: <Artwork kind="button" />,
              className: `illustrated-button ${props.className ?? ''}`,
            }
          : {})}
      />
    );
  },
);

const SwitchView = forwardRef<ComponentRef<typeof AntSwitch>, ComponentProps<typeof AntSwitch>>(
  (props, ref) => {
    const enabled = useIllustratedControls();
    const control = <AntSwitch {...props} ref={ref} />;
    return (
      <ControlFrame kind="toggle" enabled={enabled && props.size !== 'small'}>
        {control}
      </ControlFrame>
    );
  },
);

const SliderView = forwardRef<ComponentRef<typeof AntSlider>, ComponentProps<typeof AntSlider>>(
  (props, ref) => {
    const enabled = useIllustratedControls();
    const control = <AntSlider {...props} ref={ref} />;
    return (
      <ControlFrame kind="slider" enabled={enabled && !props.range && !props.vertical}>
        {control}
      </ControlFrame>
    );
  },
);

const CheckboxView = forwardRef<
  ComponentRef<typeof AntCheckbox>,
  ComponentProps<typeof AntCheckbox>
>((props, ref) => {
  const enabled = useIllustratedControls();
  const control = <AntCheckbox {...props} ref={ref} />;
  return (
    <ControlFrame kind="checkbox" enabled={enabled && !props.indeterminate}>
      {control}
    </ControlFrame>
  );
});

const InputView = forwardRef<ComponentRef<typeof AntInput>, ComponentProps<typeof AntInput>>(
  (props, ref) => {
    const enabled = useIllustratedControls();
    const control = <AntInput {...props} ref={ref} />;
    const plain =
      !props.prefix &&
      !props.suffix &&
      !props.addonBefore &&
      !props.addonAfter &&
      (props.type === undefined || props.type === 'text') &&
      props.size !== 'small';
    return (
      <ControlFrame kind="input" enabled={enabled && plain}>
        {control}
      </ControlFrame>
    );
  },
);

function ProgressView(props: ComponentProps<typeof AntProgress>) {
  const enabled = useIllustratedControls();
  const control = <AntProgress {...props} />;
  return (
    <ControlFrame
      kind="progress"
      enabled={enabled && (props.type === undefined || props.type === 'line')}
    >
      {control}
    </ControlFrame>
  );
}

// 保留 Group、TextArea、Password 等复合控件及原有公开类型。
export const Button = Object.assign(ButtonView, { Group: AntButton.Group }) as typeof AntButton;
export const Switch = SwitchView as typeof AntSwitch;
export const Slider = SliderView as typeof AntSlider;
export const Checkbox = Object.assign(CheckboxView, {
  Group: AntCheckbox.Group,
}) as typeof AntCheckbox;

export const Input = Object.assign(InputView, {
  TextArea: AntInput.TextArea,
  Password: AntInput.Password,
  Search: AntInput.Search,
  OTP: AntInput.OTP,
}) as typeof AntInput;
export const Progress = ProgressView as typeof AntProgress;
