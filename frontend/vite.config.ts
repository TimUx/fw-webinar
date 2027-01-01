import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const backend = 'http://localhost:3000';

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: {
    // "/assets" already belongs to the uploaded logos
    assetsDir: 'static',
    emptyOutDir: true,
    chunkSizeWarningLimit: 700, // The text editor, only loaded by the administration
    rollupOptions: { input: ['index.html', 'admin.html'].map(name => `${import.meta.dirname}/${name}`) }
  },
  server: {
    proxy: { '/api': backend, '/uploads': backend, '/assets': backend }
  }
});
