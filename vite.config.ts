import { defineConfig } from 'vite';

// `base: './'` keeps every asset path relative, so the same build runs from
// GitHub Pages (/UNBOUND/), the Claude artifact host and `vite preview`.
export default defineConfig({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('@dimforge')) return 'rapier';
          if (id.includes('node_modules/three')) return 'three';
          return undefined;
        },
      },
    },
  },
});
