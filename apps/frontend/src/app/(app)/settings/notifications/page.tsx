'use client';

import React, { Suspense, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { PushDeviceSettings } from '@/features/push-notifications/ui/push-device-settings';
import { workspaceSystem } from '@/shared/config/workspace';
import { useAuth } from '@/shared/auth/use-auth';
import { Button, LoadingState, PageHeader } from '@/shared/ui/foundation';
import { getUserDisplayName, getUserRoleLabel } from '@/shared/lib/display-name';
import { AvatarPhotoDialog } from '@/shared/ui/user-avatar/avatar-photo-dialog';
import { MediaActionIcon } from '@/shared/ui/app-shell/media-action-icon';
import { UserAvatar } from '@/shared/ui/user-avatar/user-avatar';
import { avatarPhotoUrl } from '@/shared/ui/user-avatar/avatar-photo';
import styles from './profile.module.css';

export default function NotificationSettingsPage(): React.JSX.Element {
  return <Suspense fallback={<LoadingState label="Загружаем настройки…" />}><SettingsSection /></Suspense>;
}

function SettingsSection() {
  const params = useSearchParams();
  if (workspaceSystem && params.get('section') === 'profile' && !params.has('delivery')) return <Profile />;
  return <PushDeviceSettings />;
}

function Profile() {
  const { user, refreshUser, logout, capabilitiesRefreshError } = useAuth();
  const [editing, setEditing] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  if (!user) return <LoadingState label="Загрузка профиля…" />;
  const name = getUserDisplayName(user);
  const photo = avatarPhotoUrl('/auth/me/avatar', user.avatarUpdatedAt);
  return <div className={`ui-page ${styles.profile}`}>
    <PageHeader title="Мой профиль" />
    <div className="ui-inline">
      <UserAvatar fullName={name} variant="soft" size="medium" photoUrl={photo} decorative />
      <div><h2 className="ui-section-title">{name}</h2>
        <span className="ui-text-muted">{getUserRoleLabel(user.roleCode)} · {user.login}</span>
      </div>
    </div>
    <button type="button" ref={trigger} className="ui-button ui-button--ghost" onClick={() => setEditing(user.id)}><MediaActionIcon name="camera" /> Изменить фото</button>
    <nav aria-label="Профиль" className={styles.links}>
      <Link href="/settings/notifications">Уведомления на устройстве</Link>
      {!capabilitiesRefreshError && user.capabilities?.canManageUserAccess && (user.roleCode === 'founder' || user.roleCodes.includes('founder')) &&
        <Link href="/settings">Пользователи и доступы</Link>}
    </nav>
    <Button variant="ghost" onClick={() => void logout()}>Выйти</Button>
    {editing === user.id && <AvatarPhotoDialog key={user.id} path="/auth/me/avatar"
      title="Фото профиля" name={name} currentPhoto={photo} returnFocusRef={trigger}
      onClose={() => setEditing(null)} onSaved={() => refreshUser({ force: true })} />}
  </div>;
}
