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
    return enabled && props.size !== 'small' ? (
      <ControlFrame kind="toggle">{control}</ControlFrame>
    ) : (
      control
    );
  },
);

const SliderView = forwardRef<ComponentRef<typeof AntSlider>, ComponentProps<typeof AntSlider>>(
  (props, ref) => {
    const enabled = useIllustratedControls();
    const control = <AntSlider {...props} ref={ref} />;
    return enabled && !props.range && !props.vertical ? (
      <ControlFrame kind="slider">{control}</ControlFrame>
    ) : (
      control
    );
  },
);

const CheckboxView = forwardRef<
  ComponentRef<typeof AntCheckbox>,
  ComponentProps<typeof AntCheckbox>
>((props, ref) => {
  const enabled = useIllustratedControls();
  const control = <AntCheckbox {...props} ref={ref} />;
  return enabled && !props.indeterminate ? (
    <ControlFrame kind="checkbox">{control}</ControlFrame>
  ) : (
    control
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
    return enabled && plain ? <ControlFrame kind="input">{control}</ControlFrame> : control;
  },
);

function ProgressView(props: ComponentProps<typeof AntProgress>) {
  const enabled = useIllustratedControls();
  const control = <AntProgress {...props} />;
  return enabled && (props.type === undefined || props.type === 'line') ? (
    <ControlFrame kind="progress">{control}</ControlFrame>
  ) : (
    control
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
