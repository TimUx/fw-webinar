import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { rateLimit, type Options } from 'express-rate-limit';
import helmet from 'helmet';
import multer from 'multer';
import { config } from './config.ts';
import { HttpError } from './errors.ts';
import { adminRouter } from './routes/admin.ts';
import { authRouter } from './routes/auth.ts';
import { publicRouter } from './routes/public.ts';

const limit = (options: Partial<Options>) => rateLimit({
  windowMs: 15 * 60_000,
  message: { error: 'Zu viele Anfragen. Bitte versuche es in einigen Minuten noch einmal.' },
  validate: { trustProxy: false },
  ...options
});
const isNarration = (req: Request) => /^\/webinars\/[^/]+\/slides\/[^/]+\/(audio|cues)\/?$/.test(req.path);
// The editor saves automatically, and nobody gets further than 401 here without a login
const isAdmin = (req: Request) => req.path.startsWith('/admin/');

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Exactly one reverse proxy
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'img-src': ["'self'", 'data:', 'blob:', 'https:'],
        'media-src': ["'self'", 'blob:'],
        'style-src': ["'self'", "'unsafe-inline'"],
        'upgrade-insecure-requests': null // Also used without HTTPS in the local network
      }
    }
  }));

  // A whole group often shares one IP address, because it uses the same Wi-Fi
  app.use('/api/auth', limit({ max: 10, skipSuccessfulRequests: true }));
  app.use('/api', limit({ max: 6000, skip: req => !isNarration(req) }));
  app.use('/api', limit({ max: 3000, skip: req => !isAdmin(req) }));
  app.use('/api', limit({ max: 1000, skip: req => isNarration(req) || isAdmin(req) }));

  app.use(express.json({ limit: '10mb' }));
  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', publicRouter);
  app.use('/api', () => { throw new HttpError(404, 'Nicht gefunden'); });

  // Only pictures are public, not presentations and recordings
  const notFound = (_req: Request, res: Response) => { res.status(404).type('text').send('Nicht gefunden'); };
  app.use('/uploads', (req, res, next) => {
    if (!/\.(png|jpe?g|gif|svg|webp)$/i.test(req.path)) return notFound(req, res);
    // Uploaded SVG files must not execute scripts on this domain
    res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    next();
  }, express.static(config.uploadsDir, { maxAge: '7d' }), notFound);
  app.use('/assets', express.static(config.assetsDir, { maxAge: '1h' }), notFound);
  app.use('/static', express.static(path.join(config.frontendDir, 'static'), { maxAge: '1y', immutable: true }), notFound);

  // Addresses of version 1.x
  app.get(['/webinar', '/webinar/*rest'], (req, res) => {
    res.redirect(typeof req.query.id === 'string' ? `/w/${encodeURIComponent(req.query.id)}` : '/');
  });
  app.get('/admin/login.html', (_req, res) => { res.redirect('/admin/'); });

  const page = (name: string) => (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-cache').sendFile(path.join(config.frontendDir, name));
  };
  app.get('/admin', page('admin.html'));
  app.get(['/', '/w/:id'], page('index.html'));
  app.use(notFound);

  app.use((error: Error & { status?: number }, req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) { res.destroy(); return; }
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE' ? 'Die Datei ist zu groß.' : 'Die Datei konnte nicht hochgeladen werden.';
      res.status(400).json({ error: message });
    } else if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message, ...error.details });
    } else if (error.status && error.status < 500) {
      res.status(error.status).json({ error: 'Ungültige Anfrage' });
    } else {
      console.error(`${req.method} ${req.path}:`, error);
      res.status(500).json({ error: 'Es ist ein unerwarteter Fehler aufgetreten.' });
    }
  });
  return app;
}
