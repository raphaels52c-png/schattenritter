import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

function vrmMimePlugin(): Plugin {
  return {
    name: 'vrm-mime-type',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url && /\.vrm(\?.*)?$/i.test(req.url)) {
          res.setHeader('Content-Type', 'model/gltf-binary');
        }
        next();
      });
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), vrmMimePlugin()],
  server: {
    port: 5173,
    host: true,
  },
});
