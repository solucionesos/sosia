import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

function brandHtmlAndManifestPlugin() {
  const brand = String(process.env.VITE_BRAND || 'sos').trim().toLowerCase();
  if (brand !== 'tactica') {
    return { name: 'brand-noop' };
  }

  return {
    name: 'brand-tactica-html-manifest',
    transformIndexHtml(html) {
      return html
        .replace(
          /<title>.*?<\/title>/,
          '<title>Táctica IA — Asistente Gerencial IA para Odoo ERP | Táctica Web</title>'
        )
        .replace(/content="#51344D"/g, 'content="#BA448E"')
        .replace(/content="SoSIA"/g, 'content="Táctica IA"')
        .replace(/href="\.\/favicon\.png"/g, 'href="./brands/tactica/favicon.png"')
        .replace(/href="\.\/apple-touch-icon\.png"/g, 'href="./brands/tactica/apple-touch-icon.png"');
    },
    closeBundle() {
      const distManifest = path.resolve(process.cwd(), 'dist', 'manifest.webmanifest');
      const manifest = {
        name: 'Táctica IA — Asistente Gerencial Odoo ERP',
        short_name: 'Táctica IA',
        description:
          'Asistente Gerencial de Inteligencia Artificial para Odoo ERP — Táctica Web (Soluciones Digitales Estratégicas).',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait-primary',
        background_color: '#FFFFFF',
        theme_color: '#BA448E',
        lang: 'es-CO',
        icons: [
          {
            src: './brands/tactica/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any maskable',
          },
          {
            src: './brands/tactica/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any maskable',
          },
        ],
      };
      if (fs.existsSync(path.dirname(distManifest))) {
        fs.writeFileSync(distManifest, JSON.stringify(manifest, null, 2), 'utf-8');
      }
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), brandHtmlAndManifestPlugin()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY || 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
});
