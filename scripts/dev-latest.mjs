import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import process from 'node:process';
import net from 'node:net';

const canListen = (port, host) => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve(false);
    else reject(error);
  });
  server.once('listening', () => server.close(() => resolve(true)));
  server.listen(port, host);
});

const worktreeOutput = execFileSync(
  'git',
  ['worktree', 'list', '--porcelain'],
  { cwd: process.cwd(), encoding: 'utf8' },
);
const canonicalLine = worktreeOutput
  .split(/\r?\n/)
  .find((line) => line.startsWith('worktree '));

if (!canonicalLine) {
  throw new Error('Unable to resolve the canonical Git worktree.');
}

const canonicalRoot = path.resolve(canonicalLine.slice('worktree '.length));
if (process.argv.includes('--print-root')) {
  process.stdout.write(`${canonicalRoot}\n`);
  process.exit(0);
}

const targetScript = process.argv.slice(2).find(
  (argument) => argument !== '--print-root' && !argument.startsWith('-'),
) ?? 'dev:local';

if (targetScript === 'dev:local') {
  const preferredPort = Number(process.env.TOV1050_DEV_PORT || 5174);
  if (!Number.isInteger(preferredPort) || preferredPort < 1 || preferredPort > 65535) {
    throw new Error('TOV1050_DEV_PORT must be an integer between 1 and 65535.');
  }
  let devPort = preferredPort;
  // Match Vite's localhost binding. A wildcard bind misses an existing ::1
  // listener on some Windows installations.
  while (devPort <= 65535 && !(await canListen(devPort, 'localhost'))) devPort += 1;
  if (devPort > 65535) throw new Error('No available localhost development port.');
  process.env.TOV1050_DEV_PORT = String(devPort);
  if (devPort !== preferredPort) {
    process.stdout.write(`Port ${preferredPort} is occupied. Starting on http://localhost:${devPort}/\n`);
  }
}

if (path.resolve(process.cwd()) !== canonicalRoot) {
  process.stdout.write(`Starting latest code from ${canonicalRoot}\n`);
}

const npmCli = process.env.npm_execpath;
const npmCommand = npmCli ? process.execPath : (process.platform === 'win32' ? 'npm.cmd' : 'npm');
const npmArguments = npmCli ? [npmCli, 'run', targetScript] : ['run', targetScript];
const child = spawn(npmCommand, npmArguments, {
  cwd: canonicalRoot,
  env: { ...process.env, NODE_USE_SYSTEM_CA: '1' },
  stdio: 'inherit',
});

child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
