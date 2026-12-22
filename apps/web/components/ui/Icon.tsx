// The whole icon set (DESIGN.md Icons). Phosphor Regular only, imported per icon, 20px by default
// (16px inside chips and the status pill), colour from currentColor. ESLint blocks Phosphor
// imports anywhere else, so a ninth icon has to be added here, with a reason.
import { ArrowClockwise } from '@phosphor-icons/react/dist/ssr/ArrowClockwise';
import { Bell } from '@phosphor-icons/react/dist/ssr/Bell';
import { BellSlash } from '@phosphor-icons/react/dist/ssr/BellSlash';
import { CaretLeft } from '@phosphor-icons/react/dist/ssr/CaretLeft';
import { Check } from '@phosphor-icons/react/dist/ssr/Check';
import { List } from '@phosphor-icons/react/dist/ssr/List';
import { Microphone } from '@phosphor-icons/react/dist/ssr/Microphone';
import { PaperPlaneRight } from '@phosphor-icons/react/dist/ssr/PaperPlaneRight';
import { X } from '@phosphor-icons/react/dist/ssr/X';

const ICONS = {
  send: PaperPlaneRight,
  mic: Microphone,
  check: Check,
  retry: ArrowClockwise,
  bell: Bell,
  bellOff: BellSlash,
  menu: List,
  back: CaretLeft,
  close: X,
} as const;

export type IconName = keyof typeof ICONS;
export const ICON_NAMES = Object.keys(ICONS) as IconName[];

export interface IconProps {
  name: IconName;
  /** 20 everywhere, 16 only inside chips and the status pill. */
  size?: 16 | 20;
  className?: string;
}

/**
 * Decorative by design: the control around it carries the accessible name (an icon-only button
 * gets `aria-label`, e.g. "Send message"), so the SVG itself is hidden from assistive tech.
 */
export function Icon({ name, size = 20, className }: IconProps) {
  const Component = ICONS[name];
  return (
    <Component
      size={size}
      weight="regular"
      color="currentColor"
      aria-hidden="true"
      focusable="false"
      {...(className === undefined ? {} : { className })}
    />
  );
}
