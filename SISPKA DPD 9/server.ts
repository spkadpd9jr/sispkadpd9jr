import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { authRoutes } from './src/server/routes/authRoutes';
import { publicRoutes } from './src/server/routes/publicRoutes';
import { adminRoutes } from './src/server/routes/adminRoutes';
import { contentRoutes } from './src/server/routes/contentRoutes';
import { governanceRoutes } from './src/server/routes/governanceRoutes';
import { operationsRoutes } from './src/server/routes/operationsRoutes';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Baseline security & non-indexing headers
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.path.startsWith('/api/internal') || req.path.startsWith('/api/auth') || req.path.startsWith('/dashboard')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'SISPKA DPD 9 JEMBER' });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/public', publicRoutes);
  app.use('/api/internal', adminRoutes);
  app.use('/api/internal', contentRoutes);
  app.use('/api/internal', governanceRoutes);
  app.use('/api/internal', operationsRoutes);

  // API error handler (multer / JSON / unexpected errors without stack leak)
  app.use('/api', (err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[API Error]', err.message);
    if (err.message && err.message.includes('Tipe berkas')) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err.name === 'MulterError') {
      res.status(400).json({ error: 'Ukuran berkas melebihi batas maksimal 10 MB atau format unggahan tidak sesuai.' });
      return;
    }
    res.status(500).json({ error: 'Terjadi kesalahan pada server saat memproses permintaan.' });
  });

  // Catch unmatched /api/* routes before SPA HTML fallback so API calls never receive index.html
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build aplikasi belum tersedia. Jalankan npm run build terlebih dahulu.');
      }
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`SISPKA DPD 9 JEMBER berjalan di http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
