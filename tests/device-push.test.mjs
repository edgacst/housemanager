import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { deliverDevicePush } from '../scripts/device-push.mjs';

const delivery = { id: 'sample', kind: 'invoice', endpoint: 'https://fcm.googleapis.com/fcm/send/sample', p256dh: 'public-device-key', auth_key: 'device-auth',
  account_id: 'anonymous-account-id', badge_count: 3, badge_revision: 8 };

test('device push accepts only recognized HTTPS push services', async () => {
  for (const endpoint of [
    'http://fcm.googleapis.com/path', 'https://localhost:45432/', 'https://fcm.googleapis.com.attacker.example/path',
    'https://fcm.googleapis.com@attacker.example/path', 'https://fcm.googleapis.com:8080/path',
  ]) {
    const send = () => assert.fail('Must not contact an untrusted endpoint');
    assert.equal(await deliverDevicePush({ ...delivery, endpoint }, {}, send), 'gone');
  }
  const send = async (subscription, payload) => {
    assert.equal(subscription.endpoint, delivery.endpoint);
    assert.deepEqual(Object.keys(JSON.parse(payload)).sort(), ['badge', 'body', 'id', 'path']);
    assert.equal(JSON.parse(payload).path, '/tenant');
    assert.deepEqual(JSON.parse(payload).badge, { account: delivery.account_id, count: 3, revision: 8 });
  };
  assert.equal(await deliverDevicePush(delivery, {}, send), 'sent');
});

test('device push distinguishes expired subscriptions from temporary failures', async () => {
  const failed = (statusCode) => async () => { throw Object.assign(new Error('Provider result'), { statusCode }); };
  assert.equal(await deliverDevicePush(delivery, {}, failed(410)), 'gone');
  assert.equal(await deliverDevicePush(delivery, {}, failed(429)), 'retry');
  assert.equal(await deliverDevicePush(delivery, {}, failed(503)), 'retry');
  assert.equal(await deliverDevicePush(delivery, {}, failed(400)), 'discard');
});

test('the service worker updates the app badge and ignores stale or unrelated pushes', async () => {
  const worker = await readFile(new URL('../public/app-worker.js', import.meta.url), 'utf8');
  const handlers = new Map();
  const stored = new Map();
  const badges = [];
  const notifications = [];
  runInNewContext(worker, {
    URL, Response,
    caches: { open: async () => ({
      match: async (key) => stored.get(key)?.clone(),
      put: async (key, response) => stored.set(key, response),
      delete: async (key) => stored.delete(key),
    }) },
    self: {
      location: { origin: 'https://housemanager.example' },
      addEventListener: (type, listener) => handlers.set(type, listener),
      clients: { matchAll: async () => [] },
      navigator: {
        setAppBadge: async (number) => badges.push(number),
        clearAppBadge: async () => badges.push(0),
      },
      registration: { showNotification: async (title, options) => notifications.push(options.data.path) },
    },
  });
  function dispatch(type, data) {
    let task;
    handlers.get(type)({ data, waitUntil: (promise) => { task = promise; } });
    return task;
  }
  const account = '00000000-0000-0000-0000-000000000001';
  const otherAccount = '00000000-0000-0000-0000-000000000002';
  const sync = (badge) => dispatch('message', { type: 'housemanager-badge', badge });
  const push = (badge, path) => dispatch('push', { json: () => ({ badge, path }) });
  await sync({ account, count: 0, revision: 0 });
  await push({ account, count: 2, revision: 2 }, '/');
  await sync({ account, count: 0, revision: 3 });
  await push({ account, count: 1, revision: 1 });
  await push({ account: otherAccount, count: 8, revision: 8 });
  await push({ account, count: 1, revision: 4 }, '/tenant');
  await sync({ account: null });
  await push({ account, count: 1, revision: 5 });
  assert.deepEqual(badges, [0, 2, 0, 1, 0]);
  assert.deepEqual(notifications, ['/app', '/app', '/app', '/tenant', '/app']);
});
