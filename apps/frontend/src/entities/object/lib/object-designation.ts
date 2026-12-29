export function objectDesignation(item: { name: string; internalName?: string | null }) {
  const code = item.internalName?.trim();
  return code && code !== item.name.trim() ? code : null;
}
