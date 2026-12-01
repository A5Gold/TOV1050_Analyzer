import assert from 'node:assert/strict';
import net from 'node:net';
import test from 'node:test';
import { findAvailablePort } from './dev-ports.mjs';

test('finds an available IPv4 API port when the preferred port is already bound', async () => {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });

  try {
    const occupiedPort = listener.address().port;
    assert.equal(await findAvailablePort(occupiedPort, '127.0.0.1'), occupiedPort + 1);
  } finally {
    await new Promise((resolve, reject) => listener.close(error => error ? reject(error) : resolve()));
  }
});

test('keeps the preferred port when it is available on the requested host', async () => {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const preferredPort = probe.address().port;
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));

  assert.equal(await findAvailablePort(preferredPort, '127.0.0.1'), preferredPort);
});

test('rejects invalid preferred port configuration', async () => {
  await assert.rejects(findAvailablePort(0, '127.0.0.1'), /integer between 1 and 65535/);
});
