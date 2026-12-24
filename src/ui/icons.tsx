/** Свой набор значков: сетка 20, линия 1.6, скруглённые концы. */
const P = {
  down: 'M5.5 8l4.5 4.5L14.500 8',
  right: 'M8 5.500l4.500 4.500L8 14.500',
  left: 'M12 5.500L7.500 10l4.500 4.500',
  up: 'M5.500 12L10 7.500l4.500 4.500',
  close: 'M5.500 5.500l9 9M14.500 5.500l-9 9',
  check: 'M4.500 10.500l3.700 3.700 7.300-8.200',
  plus: 'M10 4.500v11M4.500 10h11',
  minus: 'M4.500 10h11',
  search: 'M9 14.200a5.200 5.200 0 100-10.400 5.200 5.200 0 000 10.400zM12.800 12.800l3.700 3.700',
  undo: 'M7.500 4.500L4 8l3.500 3.500M4.500 8h7a4.200 4.200 0 010 8.400H8',
  redo: 'M12.500 4.500L16 8l-3.500 3.500M15.500 8h-7a4.200 4.200 0 000 8.400H12',
  link: 'M8.500 11.500l3-3M9.300 6.200l1.400-1.400a3.200 3.200 0 014.500 4.500l-1.400 1.400M10.700 13.800l-1.400 1.400a3.200 3.200 0 01-4.500-4.500l1.400-1.400',
  download: 'M10 3.500v9M6.300 9l3.700 3.700L13.700 9M4 16.500h12',
  menu: 'M3.500 7h13M3.500 13h13',
  more: 'M5 10h.01M10 10h.01M15 10h.01',
  warn: 'M10 3.800l7 12.200H3l7-12.200zM10 8.500v3.500M10 14.200h.01',
  info: 'M10 17a7 7 0 100-14 7 7 0 000 14zM10 9.300v4M10 6.700h.01',
  stop: 'M10 17a7 7 0 100-14 7 7 0 000 14zM5.300 5.300l9.400 9.400',
  copy: 'M7.500 7.500v-3h8v8h-3M4.500 7.500h8v8h-8z',
  mail: 'M3 5.500h14v9.500H3zM3.500 6l6.500 5 6.500-5',
  out: 'M8 4.500H4.500v11h11V12M11.500 3.500h5v5M16.200 3.800L9.500 10.500',
  func: 'M12.500 4.300c-2.400-.9-3.400.3-3.700 2.400L7.500 14c-.3 1.900-1.300 2.900-3.300 2.200M5.500 8.700h7M11.500 12l4 4M15.500 12l-4 4',
  line: 'M3.500 14l4-5 3.500 2.500 5.500-7M3.500 16.800h13',
  area: 'M3.500 13l4-4 3.500 2 5.500-6v11.500h-13z',
  share: 'M3.500 4h13v12.500h-13zM3.500 11l4-2 4.500 1.500 4.500-3.500',
  bar: 'M4 5.500h12M4 10h8.500M4 14.500h5',
  heat: 'M3.500 3.500h5.500v5.500H3.500zM11 3.500h5.500v5.500H11zM3.500 11h5.500v5.500H3.500zM11 11h5.500v5.500H11z',
  scatter: 'M3.500 3.500v13h13M7 12.500h.01M9.500 9h.01M12 11h.01M14.500 6h.01',
  table: 'M3.500 4.500h13v11h-13zM3.500 8.300h13M8 8.300v7.200',
  coef: 'M10 3.500v13M5 6.500h7M11 10h5.500M4 13.500h5',
  fit: 'M4 16L16 4M6 11h.01M9 13h.01M10 7.500h.01M13.500 9.500h.01',
  irf: 'M3.500 13c3-9 5-9 6.500-5s3.500 4 6.500 4M3.500 16.500h13',
  play: 'M7 4.800v10.400l8-5.200z',
  pause: 'M7 5v10M13 5v10',
  drag: 'M7.500 5h.01M12.500 5h.01M7.500 10h.01M12.500 10h.01M7.500 15h.01M12.500 15h.01',
  file: 'M5.500 3.500h6l3.500 3.500v9.500h-9.500zM11.500 3.500V7H15',
  code: 'M7 6.500L3.500 10 7 13.500M13 6.500l3.500 3.500-3.500 3.500',
  star: 'M10 3.500l2 4.300 4.500.6-3.300 3.200.8 4.700-4-2.300-4 2.300.8-4.700L3.500 8.400l4.500-.6z',
  trash: 'M4.500 6h11M8 6V4.200h4V6M6 6l.7 10h6.600L14 6',
  layers: 'M10 3.500l7 3.700-7 3.700-7-3.700zM3.500 10.800L10 14.300l6.500-3.500M3.500 13.800L10 17.300l6.500-3.500',
} as const;

export type IconName = keyof typeof P;

export function Icon({ name, size = 20, className }: { name: IconName; size?: number; className?: string }) {
  const dots = name === 'more' || name === 'drag';
  return (
    <svg className={className ? `icon ${className}` : 'icon'} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={dots ? 2.4 : 1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={P[name]} />
    </svg>
  );
}

/** Знак деления: любой показатель здесь начинается с отношения. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" rx="18" fill="#0b6b4a" />
      <circle cx="32" cy="17.5" r="5.5" fill="#fff" />
      <rect x="13" y="28.5" width="38" height="7" rx="3.5" fill="#fff" />
      <circle cx="32" cy="46.5" r="5.5" fill="#fff" />
    </svg>
  );
}
