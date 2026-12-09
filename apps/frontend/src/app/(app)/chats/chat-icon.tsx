import React from 'react';
import { MediaActionIcon } from '@/shared/ui/app-shell/media-action-icon';
import { AttachmentIcon } from '@/shared/ui/media-entry/attachment-icon';

type ChatIconName =
  | 'search'
  | 'close'
  | 'compose'
  | 'more'
  | 'attach'
  | 'send'
  | 'heart'
  | 'reply'
  | 'forward'
  | 'edit'
  | 'trash'
  | 'archive'
  | 'gallery'
  | 'file'
  | 'people'
  | 'panel'
  | 'jump'
  | 'pin'
  | 'bell'
  | 'mute'
  | 'clear'
  | 'copy'
  | 'back';

export function ChatIcon({ name }: { name: ChatIconName }): React.JSX.Element {
  if (name === 'attach') return <AttachmentIcon />;
  if (
    name === 'close' ||
    name === 'edit' ||
    name === 'trash' ||
    name === 'archive' ||
    name === 'gallery' ||
    name === 'file'
  ) {
    return <MediaActionIcon name={name} />;
  }
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === 'search' ? (
        <>
          <circle cx="10.5" cy="10.5" r="6.5" />
          <path d="m16 16 4 4" />
        </>
      ) : null}
      {name === 'compose' ? (
        <>
          <path d="M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M14 4l6 6M10 14l4-1L22 5l-3-3-8 8-1 4Z" />
        </>
      ) : null}
      {name === 'more' ? (
        <>
          <circle cx="5" cy="12" r="1" />
          <circle cx="12" cy="12" r="1" />
          <circle cx="19" cy="12" r="1" />
        </>
      ) : null}
      {name === 'send' ? <path d="m3 3 18 9-18 9 3-9-3-9Zm3 9h15" /> : null}
      {name === 'heart' ? (
        <path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z" />
      ) : null}
      {name === 'people' ? <><circle cx="9" cy="8" r="3" /><path d="M3 19v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M16 5a3 3 0 0 1 0 6m5 8v-2a4 4 0 0 0-3-3.9" /></> : null}
      {name === 'panel' ? <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M15 4v16" /></> : null}
      {name === 'jump' ? <path d="M7 17 17 7M7 7h10v10" /> : null}
      {name === 'pin' ? <path d="m14 4 6 6-3 1-3 4v3l-2 2-3-4-4-3 2-2h3l4-3 1-3M9 16l-5 5" /> : null}
      {name === 'bell' || name === 'mute' ? <><path d="M10 19a2 2 0 0 0 4 0M18 10V9a6 6 0 0 0-9-5M6 9v4l-2 3h16l-1.3-2" />{name === 'mute' ? <path d="m3 3 18 18" /> : <path d="M9 4a6 6 0 0 0-3 5m12 1v3l.7 1" />}</> : null}
      {name === 'clear' ? <><circle cx="12" cy="12" r="8" /><path d="m9 9 6 6m0-6-6 6" /></> : null}
      {name === 'copy' ? <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></> : null}
      {name === 'reply' ? (
        <path d="m10 5-7 7 7 7v-5c5 0 8 1 11 5-1-7-4-10-11-10V5Z" />
      ) : null}
      {name === 'forward' ? (
        <path d="m14 5 7 7-7 7v-5c-5 0-8 1-11 5 1-7 4-10 11-10V5Z" />
      ) : null}
      {name === 'back' ? <path d="m14 5-7 7 7 7M7 12h14" /> : null}
    </svg>
  );
}
