import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base` is set for GitHub Pages project sites (https://user.github.io/<repo>/).
// Leave as '/' for Firebase Hosting or a custom domain. Override with BASE_PATH env.
// A short, stable id for the build a crash came from. Falls back to the time
// so a local build is still distinguishable from a deployed one.
const BUILD_ID = process.env.GITHUB_SHA?.slice(0, 7)
  || new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');

export default defineConfig({
  define: { 'import.meta.env.VITE_BUILD_ID': JSON.stringify(BUILD_ID) },
  plugins: [react()],
  base: process.env.BASE_PATH || '/',
  server: { port: 5173, open: true },
  // Node env by default (the lib tests are pure functions); component tests
  // opt into jsdom with a // @vitest-environment jsdom docblock.
  test: { environment: 'node' },
  build: {
    chunkSizeWarningLimit: 1600,
    rollupOptions: {
      output: {
        // Split heavy vendors so they cache independently of app code.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          mui: ['@mui/material', '@mui/icons-material', '@mui/x-date-pickers'],
          firebase: ['firebase/app', 'firebase/auth', 'firebase/firestore'],
          pdfjs: ['pdfjs-dist'],
          // Maths rendering: only some subjects ever touch it, and it caches
          // independently of app code that changes far more often.
          katex: ['katex'],
        },
      },
    },
  },
});
