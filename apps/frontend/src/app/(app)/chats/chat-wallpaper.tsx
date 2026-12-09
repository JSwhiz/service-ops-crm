'use client';

import React, { useEffect, useState } from 'react';
import { Dialog } from '@/shared/ui/overlays/overlays';
import styles from './chat-telegram-pilot.module.css';

const wallpapers = [
  { id: 'plain', label: 'Однотонный фон' },
  { id: 'mist', label: 'Мягкий градиент' },
  { id: 'grid', label: 'Точки' },
] as const;
type Wallpaper = typeof wallpapers[number]['id'];
type Preferences = { common: Wallpaper; rooms: Record<string, Wallpaper> };
const defaultPreferences: Preferences = { common: 'plain', rooms: {} };

function asWallpaper(value: unknown): Wallpaper | undefined {
  return wallpapers.find(option => option.id === value)?.id;
}

export function useChatWallpaper(userId?: string) {
  const key = userId ? `service-ops.chat.wallpaper.${userId}` : null;
  const [stored, setStored] = useState<{ key: string; settings: Preferences } | null>(null);
  const settings = stored && stored.key === key ? stored.settings : defaultPreferences;
  useEffect(() => {
    if (!key) return;
    try {
      const raw = localStorage.getItem(key);
      const oldValue = asWallpaper(raw);
      const value = raw && !oldValue ? JSON.parse(raw) as Partial<Preferences> | null : null;
      setStored({ key, settings: {
        common: oldValue ?? asWallpaper(value?.common) ?? 'plain',
        rooms: Object.fromEntries(Object.entries(value?.rooms ?? {}).flatMap(([roomId, wallpaper]) =>
          asWallpaper(wallpaper) ? [[roomId, wallpaper]] : [],
        )),
      } });
    } catch { setStored({ key, settings: defaultPreferences }); }
  }, [key]);
  const changeWallpaper = (wallpaper: Wallpaper | null, roomId?: string): void => {
    if (!key) return;
    const next = roomId
      ? { ...settings, rooms: { ...settings.rooms } }
      : { ...settings, common: wallpaper ?? 'plain' };
    if (roomId && wallpaper) next.rooms[roomId] = wallpaper;
    if (roomId && !wallpaper) delete next.rooms[roomId];
    setStored({ key, settings: next });
    try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Session-only when storage is disabled. */ }
  };
  return { settings, changeWallpaper };
}

export function ChatWallpaperDialog({ wallpaper, room, onChange, onClose }: {
  wallpaper: Wallpaper | null;
  room?: string;
  onChange: (wallpaper: Wallpaper | null) => void;
  onClose: () => void;
}): React.JSX.Element {
  const options = room ? [{ id: null, label: 'Как во всех чатах' }, ...wallpapers] : wallpapers;
  return <Dialog open title={room ? `Обои «${room}»` : 'Обои чатов'} onOpenChange={open => { if (!open) onClose(); }}>
    <div className={styles.wallpaperOptions} role="group" aria-label="Фон переписки">
      {options.map(option => <label key={option.id ?? 'default'}>
        <span data-chat-wallpaper={option.id ?? undefined} className={styles.wallpaperSwatch} aria-hidden="true" />
        <input type="radio" name="chat-wallpaper" checked={option.id === wallpaper} onChange={() => onChange(option.id)} />
        {option.label}
      </label>)}
    </div>
  </Dialog>;
}
