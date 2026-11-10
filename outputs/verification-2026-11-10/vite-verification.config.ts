import base from '../../frontend/vite.config';

// Evidence-only proxy to the isolated TWL/TKS verification backend.
export default {
  ...base,
  server: {
    ...base.server,
    port: 5192,
    proxy: { '/api': { ...base.server.proxy['/api'], target: 'http://127.0.0.1:8001' } },
  },
};
