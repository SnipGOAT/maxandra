import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
    hmr: {
      port: 3000,
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: 'index.html'
      },
      output: {
        // Service Worker должен быть в корне dist/, а не в assets/
        entryFileNames: '[name].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-dom/client'],
          'vendor-router': ['react-router-dom'],
          'vendor-motion': ['framer-motion'],
          'vendor-dnd': ['@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities'],
          'vendor-sql': ['sql.js'],
          'vendor-charts': ['recharts'],
          'vendor-capacitor': ['@capacitor/core', '@capacitor/local-notifications', '@capacitor/push-notifications'],
          'vendor-utils': ['date-fns', 'uuid', 'canvas-confetti'],
          'vendor-webpush': ['web-push'],
          'vendor-ffmpeg': ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
          'vendor-supabase': ['@supabase/supabase-js'],
          'vendor-firebase': ['firebase-admin'],
        }
      }
    },
    chunkSizeWarningLimit: 600
  },
  publicDir: 'public'
});
