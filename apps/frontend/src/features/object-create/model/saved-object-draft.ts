const storageKey = (userId: string): string => `service-ops:object-create:draft:v1:${userId}`;

export function readSavedObjectDraft<T extends object>(storage: Storage, userId: string): T | null {
  const raw = storage.getItem(storageKey(userId));
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as T : null;
  } catch {
    return null;
  }
}

export function saveObjectDraft<T extends object>(storage: Storage, userId: string, value: T): void {
  storage.setItem(storageKey(userId), JSON.stringify(value));
}

export function removeSavedObjectDraft(storage: Storage, userId: string): void {
  storage.removeItem(storageKey(userId));
}
