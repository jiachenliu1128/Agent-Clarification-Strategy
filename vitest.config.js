import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'jsdom',
    include: ['tests/frontend/**/*.test.jsx'],
    setupFiles: ['tests/frontend/setup.js'],
    clearMocks: true,
    coverage: { provider: 'v8', include: ['src/main.jsx', 'src/data.js'], reporter: ['text', 'html'], reportsDirectory: 'coverage/frontend' },
  },
});
