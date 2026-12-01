import net from 'node:net';

function canListen(port, host) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', error => {
      if (error.code === 'EADDRINUSE' || error.code === 'EACCES') resolve(false);
      else reject(error);
    });
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, host);
  });
}

export async function findAvailablePort(preferredPort, host) {
  if (!Number.isInteger(preferredPort) || preferredPort < 1 || preferredPort > 65535) {
    throw new Error(`Port must be an integer between 1 and 65535 for ${host}.`);
  }

  let port = preferredPort;
  while (port <= 65535 && !(await canListen(port, host))) port += 1;
  if (port > 65535) throw new Error(`No available port for ${host}.`);
  return port;
}
