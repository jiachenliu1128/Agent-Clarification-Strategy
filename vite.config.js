import { defineConfig, loadEnv } from 'vite';
export default defineConfig(({ mode }) => {
  const { PORT = '3001' } = loadEnv(mode, process.cwd(), 'PORT');
  return { server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: { '/api': `http://127.0.0.1:${PORT}` } } };
});
