import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { resolveBackendUrls, resolveDevProxyTarget } from './src/frontend/backendUrls';

export default defineConfig(({ mode }) => {
  const frontendEnv = loadEnv(mode, process.cwd(), 'VITE_');
  resolveBackendUrls(frontendEnv, mode === 'production');
  const backendTarget = resolveDevProxyTarget(frontendEnv.VITE_DEV_BACKEND_URL);

  return {
    plugins: [react()],
    build: {
      // Keep frontend assets separate from the backend's tsc output in dist/.
      outDir: 'dist-frontend',
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: backendTarget,
          changeOrigin: true,
        },
        '/mcp': {
          target: backendTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
