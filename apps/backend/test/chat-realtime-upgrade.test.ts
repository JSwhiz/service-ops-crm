import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { ChatRealtimeService } from '../src/modules/chats/chat-realtime.service';

test('denied chat upgrades return an HTTP status before closing, without registering a client', async () => {
  const cases = [
    { token: '', status: 401 },
    { token: 'expired', status: 401 },
    { token: 'invalid', status: 401 },
    { token: 'unavailable', status: 401 },
    { token: 'missing-key', status: 400 },
    { token: 'failure', status: 503 },
  ];
  for (const { token, status } of cases) {
    const service = new ChatRealtimeService({} as never, {
      verifyAsync: async () => {
        if (token === 'failure') throw new Error('test infrastructure failure');
        if (token === 'unavailable') return { sub: 'unavailable' };
        throw Object.assign(new Error(), { name: token === 'expired' ? 'TokenExpiredError' : 'JsonWebTokenError' });
      },
    } as never, { findById: async () => null } as never, {} as never);
    const server = new EventEmitter();
    service.attachToServer(server as never);
    const response = await new Promise<string>((resolve, reject) => {
      const socket = Object.assign(new EventEmitter(), {
        writable: true,
        end: resolve,
        write: () => reject(new Error('unexpected upgrade')),
        destroy: () => reject(new Error('unexpected socket reset')),
      });
      server.emit('upgrade', { url: '/api/v1/chats/realtime', headers: {
        'sec-websocket-key': token === 'missing-key' ? undefined : 'test',
        cookie: token ? 'service_ops_access_token=' + token : undefined,
      } }, socket);
    });
    assert.ok(response.startsWith('HTTP/1.1 ' + status + ' '));
    assert.ok(response.endsWith('Content-Length: 0\r\n\r\n'));
    assert.equal((service as unknown as { clients: Set<unknown> }).clients.size, 0);
  }
});
