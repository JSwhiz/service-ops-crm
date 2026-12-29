import React from 'react';

/**
 * Line icons used across the CRM. One stroke style (1.7 px on a 20 px grid,
 * currentColor); size is set by the consumer's CSS or the `size` prop.
 */
interface IconProps extends Omit<React.SVGProps<SVGSVGElement>, 'children'> {
  size?: number;
}

function Icon({ size, children, ...props }: IconProps & { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export function PlusIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M10 4v12M4 10h12" /></Icon>;
}

export function CloseIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="m5.5 5.5 9 9M14.5 5.5l-9 9" /></Icon>;
}

export function TrashIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M3.5 5.5h13M7.5 5.5V3.5h5v2M5.5 5.5l.7 11h7.6l.7-11M8.5 8.5v5M11.5 8.5v5" /></Icon>;
}

export function CheckIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="m4.5 10.5 3.5 3.5 7.5-8" /></Icon>;
}

export function SearchIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><circle cx="9" cy="9" r="5.5" /><path d="m13.2 13.2 3.3 3.3" /></Icon>;
}

export function PhotoZoomIcon({ direction, ...props }: IconProps & { direction: 'in' | 'out' }): React.JSX.Element {
  return <Icon {...props}><circle cx="8.5" cy="8.5" r="5.5" /><path d="m12.7 12.7 3.8 3.8M6 8.5h5" />{direction === 'in' ? <path d="M8.5 6v5" /> : null}</Icon>;
}

export function RotatePhotoIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M4 8V4m0 4h4m-4 0a6 6 0 0 1 11-2" /><rect x="7" y="9" width="9" height="7" rx="1" /></Icon>;
}

export function FitToScreenIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M7 3.5H3.5V7M13 3.5h3.5V7M16.5 13v3.5H13M7 16.5H3.5V13" /><path d="m3.5 3.5 4 4m9-4-4 4m4 9-4-4m-9 4 4-4" /></Icon>;
}

export function OneToOneIcon(props: IconProps): React.JSX.Element {
	return <Icon {...props}><path d="M4 7.5 6 6v8M14 6v8" /><circle cx="10" cy="7" r=".7" fill="currentColor" stroke="none" /><circle cx="10" cy="13" r=".7" fill="currentColor" stroke="none" /></Icon>;
}

export function ChevronDownIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="m6 8 4 4 4-4" /></Icon>;
}

export function ChevronLeftIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M12.5 4.5 7 10l5.5 5.5" /></Icon>;
}

export function ChevronRightIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M7.5 4.5 13 10l-5.5 5.5" /></Icon>;
}

export function ArrowRightIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M5 10h10m-3.5-3.5L15 10l-3.5 3.5" /></Icon>;
}

export function CalendarIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><rect x="3" y="4.5" width="14" height="12.5" rx="2" /><path d="M3 8.5h14M7 3v3M13 3v3" /></Icon>;
}

export function RefreshIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M16 7a6.5 6.5 0 1 0 .4 5M16 3v4h-4" /></Icon>;
}

export function DownloadIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M10 3v9m0 0 3.2-3.2M10 12 6.8 8.8M4 15.5h12" /></Icon>;
}

export function PencilIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M13.5 3.5a1.8 1.8 0 0 1 2.5 2.5L7 15l-3.5 1 1-3.5 9-9Z" /><path d="m12 5 3 3" /></Icon>;
}

export function PreviewIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}>
    <path d="M1.5 10c2.4-4.1 5.2-6 8.5-6s6.1 1.9 8.5 6c-2.4 4.1-5.2 6-8.5 6S3.9 14.1 1.5 10Z" />
    <circle cx="10" cy="10" r="2.6" />
  </Icon>;
}

export function FilterIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M2 5h16M5 10h10M8 15h4" /></Icon>;
}

export function SubstitutionIcon(props: IconProps): React.JSX.Element {
  return <Icon {...props}><path d="M3 6h13l-3-3m3 3-3 3M17 14H4l3-3m-3 3 3 3" /></Icon>;
}
