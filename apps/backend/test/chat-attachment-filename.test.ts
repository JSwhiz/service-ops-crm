import assert from 'node:assert/strict';
import test from 'node:test';

import { normalizeChatAttachmentFilename } from '../src/modules/files/utils/chat-attachment-filename';

test('recovers Cyrillic multipart filenames and leaves valid names alone', () => {
  for (const name of ['Снимок проверки.png', 'отчёт-№1 (ёж).pptx', 'Фото 📷.jpg', 'ҚҖ.png']) {
    const mangled = Buffer.from(name, 'utf8').toString('latin1');
    assert.equal(normalizeChatAttachmentFilename(mangled), name);
    assert.equal(normalizeChatAttachmentFilename(name), name);
  }
  for (const name of ['Report 2.pdf', 'Café.pdf', 'Ñandú.docx', 'Ð¸-é.txt', 'Ð¸\u000a.txt']) {
    assert.equal(normalizeChatAttachmentFilename(name), name);
  }
});
