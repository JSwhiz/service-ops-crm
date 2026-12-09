const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Multipart filename parameters can arrive as Latin-1 even when sent as UTF-8. */
export function normalizeChatAttachmentFilename(name: string): string {
  if (!/[\u00c2-\u00f4][\u0080-\u00bf]/u.test(name) || /[\u0100-\u{10ffff}]/u.test(name)) return name;

  try {
    const decoded = utf8.decode(Buffer.from(name, 'latin1'));
    const hasControlCharacters = Array.from(decoded).some(character => {
      const code = character.charCodeAt(0);
      return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
    });
    return /\p{Script=Cyrillic}/u.test(decoded) && !hasControlCharacters ? decoded : name;
  } catch {
    return name;
  }
}
