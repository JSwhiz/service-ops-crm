import assert from 'node:assert/strict';
import test from 'node:test';
import { PrismaClient } from '@prisma/client';
import type { ChatMessageResponseDto, ChatRoomResponseDto } from '../src/modules/chats/dto/chat-response.dto';
import { hashPassword } from '../src/modules/auth/utils/password-hash.util';
import { loginAndGetCookieHeader } from './helpers/auth';
import { createTestApp } from './helpers/create-test-app';

const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==', 'base64');

test('chat preferences, history, mentions and avatar uploads respect each account', async (t) => {
  const prisma = new PrismaClient();
  const { app, baseUrl } = await createTestApp();
  t.after(async () => { await app.close(); await prisma.$disconnect(); });
  const password = 'Chat-profile-test-46';
  const passwordHash = await hashPassword(password);
  const role = await prisma.role.findUniqueOrThrow({ where: { code: 'director' } });
  const createUser = (login: string) => prisma.user.create({
    data: { login, fullName: login, passwordHash, roles: { create: { roleId: role.id } } },
  });
  const owner = await createUser('chat-preview-owner');
  const peer = await createUser('chat-preview-peer');
  const outsider = await createUser('chat-preview-outsider');
  const [ownerCookie, peerCookie, outsiderCookie] = await Promise.all(
    [owner, peer, outsider].map(user => loginAndGetCookieHeader({ baseUrl, login: user.login, password })),
  );
  const request = (cookie: string, url: string, method = 'GET', body?: object) => fetch(`${baseUrl}/api/v1${url}`, {
    method,
    headers: { Cookie: cookie, ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const json = async <T>(result: Promise<Response>, status = 200): Promise<T> => {
    const response = await result;
    assert.equal(response.status, status);
    return response.json() as Promise<T>;
  };
  const upload = (bytes: Buffer) => {
    const body = new FormData();
    body.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'avatar.png');
    return body;
  };

  const direct = await json<ChatRoomResponseDto>(request(ownerCookie, '/chats/rooms/direct', 'POST', { targetUserId: peer.id }), 201);
  const room = `/chats/rooms/${direct.id}`;
  assert.equal((await request(outsiderCookie, `${room}/preferences`, 'PATCH', { muted: true })).status, 403);
  const preferred = await json<ChatRoomResponseDto>(request(peerCookie, `${room}/preferences`, 'PATCH', { muted: true, pinned: true }));
  assert.equal(preferred.muted, true);
  assert.ok(preferred.pinnedAt);
  assert.equal((await json<ChatRoomResponseDto[]>(request(peerCookie, '/chats/rooms')))[0]?.id, direct.id);

  const mention = { text: `Проверка @${peer.login} и @${outsider.login}` };
  const muted = await json<ChatMessageResponseDto>(request(ownerCookie, `${room}/messages`, 'POST', mention), 201);
  assert.equal(await prisma.notification.count({ where: { dedupeKey: `chat-message:${muted.id}` } }), 0);
  await json(request(peerCookie, `${room}/preferences`, 'PATCH', { muted: false }));
  const posted = await json<ChatMessageResponseDto>(request(ownerCookie, `${room}/messages`, 'POST', mention), 201);
  const notifications = await prisma.notification.findMany({ where: { dedupeKey: `chat-message:${posted.id}` } });
  assert.deepEqual(notifications.map(notification => [notification.recipientUserId, notification.title]), [[peer.id, 'Вас упомянули в чате']]);

  await json(request(peerCookie, `${room}/personal-history`, 'DELETE'));
  assert.deepEqual(await json(request(peerCookie, `${room}/messages`)), []);
  assert.equal((await request(peerCookie, `/chats/messages/${posted.id}`)).status, 403);
  assert.ok(((await json(request(ownerCookie, `${room}/messages`))) as Array<{ id: string }>).some(message => message.id === posted.id));
  const peerRooms = await json(request(peerCookie, '/chats/rooms')) as Array<{ id: string; lastMessagePreview: string | null }>;
  assert.equal(peerRooms.find(entry => entry.id === direct.id)?.lastMessagePreview, null);

  await json(request(peerCookie, `${room}/personal`, 'DELETE'));
  for (const view of ['active', 'archived']) {
    assert.equal(((await json(request(peerCookie, `/chats/rooms?view=${view}`))) as Array<{ id: string }>).some(entry => entry.id === direct.id), false);
  }
  assert.ok(((await json(request(ownerCookie, '/chats/rooms'))) as Array<{ id: string }>).some(entry => entry.id === direct.id));
  const next = await json<ChatMessageResponseDto>(request(ownerCookie, `${room}/messages`, 'POST', { text:'Новый разговор' }), 201);
  assert.deepEqual(((await json(request(peerCookie, `${room}/messages`))) as Array<{ id: string }>).map(message => message.id), [next.id]);
  assert.ok(((await json(request(peerCookie, '/chats/rooms'))) as Array<{ id: string }>).some(entry => entry.id === direct.id));

  assert.equal((await request(peerCookie, '/auth/me/avatar', 'POST', upload(Buffer.from('<svg>not an avatar</svg>')))).status, 400);
  const profile = await json<{ avatarUpdatedAt: string }>(request(peerCookie, '/auth/me/avatar', 'POST', upload(image)), 201);
  assert.equal((await json<{ avatarUpdatedAt: string }>(request(peerCookie, '/auth/me'))).avatarUpdatedAt, profile.avatarUpdatedAt);
  const peerImage = await request(ownerCookie, `${room}/participants/${peer.id}/avatar`);
  assert.equal(peerImage.status, 200);
  assert.equal(peerImage.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await peerImage.arrayBuffer()), image);
  assert.equal((await request(outsiderCookie, `${room}/participants/${peer.id}/avatar`)).status, 403);

  const group = await json<ChatRoomResponseDto>(request(ownerCookie, '/chats/rooms/group', 'POST', { title: 'Пилот проверки', participantUserIds: [peer.id] }), 201);
  const groupPath = `/chats/rooms/${group.id}`;
  assert.equal((await request(ownerCookie, `${groupPath}/personal`, 'DELETE')).status, 400);
  const groupPhoto = await json<{ avatarUpdatedAt: string }>(request(ownerCookie, `${groupPath}/avatar`, 'POST', upload(image)), 201);
  const groupRooms = await json(request(peerCookie, '/chats/rooms')) as Array<{ id: string; avatarUpdatedAt?: string }>;
  assert.equal(groupRooms.find(entry => entry.id === group.id)?.avatarUpdatedAt, groupPhoto.avatarUpdatedAt);
  assert.equal((await request(outsiderCookie, `${groupPath}/avatar`)).status, 403);

  const automatic = await createUser('chat-preview-automatic');
  const automaticCookie = await loginAndGetCookieHeader({ baseUrl, login: automatic.login, password });
  const leadership = await json<ChatRoomResponseDto>(request(ownerCookie, '/chats/rooms/code/leadership'));
  const autoMemberRoom = `/chats/rooms/${leadership.id}`;
  assert.equal(await prisma.chatRoomParticipant.count({ where: { chatRoomId: leadership.id, userId: automatic.id } }), 0);
  const automaticMessage = await json<ChatMessageResponseDto>(request(ownerCookie, `${autoMemberRoom}/messages`, 'POST', { text: `Вопрос @${automatic.login}` }), 201);
  const automaticNotice = await prisma.notification.findFirst({ where: { recipientUserId: automatic.id, dedupeKey: `chat-message:${automaticMessage.id}` } });
  assert.equal(automaticNotice?.title, 'Вас упомянули в чате');
  assert.ok((await json<{ items: Array<{ id: string }> }>(request(automaticCookie, '/notifications'))).items.some(item => item.id === automaticNotice?.id));
});
