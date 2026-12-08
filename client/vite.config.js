import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    // no dev o Vite proxia /api pro backend; em producao o Express serve tudo
    proxy: { '/api': 'http://localhost:3000' },
  },
});
