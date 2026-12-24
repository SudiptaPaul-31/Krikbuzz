// The whole icon set (DESIGN.md Icons). Phosphor Regular only, imported per icon, 20px by default
// (16px inside chips and the status pill), colour from currentColor. ESLint blocks Phosphor
// imports anywhere else, so a new icon has to be added here and to DESIGN.md's table, with a reason.
import { ArrowClockwise } from '@phosphor-icons/react/dist/ssr/ArrowClockwise';
import { ArrowsClockwise } from '@phosphor-icons/react/dist/ssr/ArrowsClockwise';
import { Bell } from '@phosphor-icons/react/dist/ssr/Bell';
import { BellSlash } from '@phosphor-icons/react/dist/ssr/BellSlash';
import { Broadcast } from '@phosphor-icons/react/dist/ssr/Broadcast';
import { CaretLeft } from '@phosphor-icons/react/dist/ssr/CaretLeft';
import { ChatsCircle } from '@phosphor-icons/react/dist/ssr/ChatsCircle';
import { Check } from '@phosphor-icons/react/dist/ssr/Check';
import { Copy } from '@phosphor-icons/react/dist/ssr/Copy';
import { DownloadSimple } from '@phosphor-icons/react/dist/ssr/DownloadSimple';
import { Eye } from '@phosphor-icons/react/dist/ssr/Eye';
import { EyeSlash } from '@phosphor-icons/react/dist/ssr/EyeSlash';
import { Gauge } from '@phosphor-icons/react/dist/ssr/Gauge';
import { Key } from '@phosphor-icons/react/dist/ssr/Key';
import { List } from '@phosphor-icons/react/dist/ssr/List';
import { Microphone } from '@phosphor-icons/react/dist/ssr/Microphone';
import { Palette } from '@phosphor-icons/react/dist/ssr/Palette';
import { PaperPlaneRight } from '@phosphor-icons/react/dist/ssr/PaperPlaneRight';
import { Pause } from '@phosphor-icons/react/dist/ssr/Pause';
import { Play } from '@phosphor-icons/react/dist/ssr/Play';
import { Question } from '@phosphor-icons/react/dist/ssr/Question';
import { ShieldCheck } from '@phosphor-icons/react/dist/ssr/ShieldCheck';
import { SignOut } from '@phosphor-icons/react/dist/ssr/SignOut';
import { Smiley } from '@phosphor-icons/react/dist/ssr/Smiley';
import { SpeakerHigh } from '@phosphor-icons/react/dist/ssr/SpeakerHigh';
import { Table } from '@phosphor-icons/react/dist/ssr/Table';
import { Target } from '@phosphor-icons/react/dist/ssr/Target';
import { Trash } from '@phosphor-icons/react/dist/ssr/Trash';
import { User } from '@phosphor-icons/react/dist/ssr/User';
import { UserCircle } from '@phosphor-icons/react/dist/ssr/UserCircle';
import { Users } from '@phosphor-icons/react/dist/ssr/Users';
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
  // Section and navigation markers, always beside their word (DESIGN.md Icons).
  live: Broadcast,
  scorecard: Table,
  predict: Target,
  chat: ChatsCircle,
  ask: Question,
  theme: Palette,
  announce: SpeakerHigh,
  account: UserCircle,
  signOut: SignOut,
  user: User,
  password: Key,
  twoStep: ShieldCheck,
  delete: Trash,
  play: Play,
  pause: Pause,
  speed: Gauge,
  newGame: ArrowsClockwise,
  users: Users,
  show: Eye,
  hide: EyeSlash,
  copy: Copy,
  download: DownloadSimple,
  emoji: Smiley,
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
