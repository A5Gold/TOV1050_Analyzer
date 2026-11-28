import { get } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

const url = new URL(`http://localhost:${process.env.TOV1050_DEV_PORT || 5174}/`);
const ready = () => new Promise(resolve => {
  const request = get(url, {
    agent: false,
    timeout: 1000,
    headers: { Accept: 'text/html' },
  }, response => {
    response.resume();
    resolve(response.statusCode >= 200 && response.statusCode < 300);
  });
  request.on('timeout', () => request.destroy());
  request.on('error', () => resolve(false));
});

const deadline = Date.now() + 90000;
while (!(await ready())) {
  if (Date.now() >= deadline) throw new Error(`Timed out waiting for ${url}`);
  await delay(300);
}
