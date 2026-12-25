import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
const appPkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

/* Масштабирует все px-размеры шрифтов (Tailwind-утилиты и собственные классы)
   через var(--font-scale), чтобы ползунок «Размер шрифта» менял весь интерфейс сразу. */
function scaleFontSizeCss(code) {
  const re = /font-size\s*:\s*(\d*\.?\d+)px(\s*!important)?/g;
  let changed = false;
  const out = code.replace(re, (_m, n, imp) => {
    changed = true;
    return `font-size:calc(${n}px * var(--font-scale, 1))${imp ? " !important" : ""}`;
  });
  return changed ? out : null;
}
function fontScaleCssPlugin() {
  return {
    name: "maxandra-font-scale",
    enforce: "post",
    transform(code, id) {
      if (!id.endsWith(".css")) return null;
      const out = scaleFontSizeCss(code);
      return out === null ? null : { code: out, map: null };
    },
    generateBundle(_options, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === "asset" && item.fileName.endsWith(".css") && typeof item.source === "string") {
          const out = scaleFontSizeCss(item.source);
          if (out !== null) item.source = out;
        }
      }
    },
  };
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appPkg.version || "1.0.0") },
  plugins: [react(), tailwindcss(), fontScaleCssPlugin()],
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
        entryFileNames: '[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
        manualChunks: {
          'vendor-react': ['react', 'react-dom'],
          'vendor-motion': ['framer-motion'],
          'vendor-sql': ['sql.js'],
          'vendor-ffmpeg': ['@ffmpeg/ffmpeg', '@ffmpeg/util'],
        }
      }
    },
    chunkSizeWarningLimit: 600,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true,
        drop_debugger: true,
        pure_funcs: ['console.log', 'console.info', 'console.debug', 'console.trace']
      }
    }
  },
  publicDir: 'public'
});
