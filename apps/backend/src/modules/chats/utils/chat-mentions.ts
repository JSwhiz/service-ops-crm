/** Logins are matched only against current eligible members of the destination room. */
export function chatMentionLogins(text: string | null): Set<string> {
  const logins = new Set<string>();
  if (!text) return logins;
  for (const match of text.matchAll(/(?:^|[^\p{L}\p{N}\p{M}_.@-])@([\p{L}\p{N}_][\p{L}\p{N}\p{M}_-]*(?:\.[\p{L}\p{N}_-]+)*)/gu)) {
    if (match[1]) logins.add(match[1].toLowerCase());
  }
  return logins;
}
