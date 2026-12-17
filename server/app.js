import { existsSync, readdirSync } from 'node:fs';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { authContext } from './lib/auth-context.js';
import { config } from './lib/config.js';
import { errorHandler, notFound } from './lib/errors.js';

const MODULES = new URL('./modules/', import.meta.url);

/**
 * Singleton: the one Express app of this process, built the first time it is asked for. Every
 * folder in server/modules with a routes.js is mounted at /api.
 */
let theApp;
export function getApp() {
  theApp ??= buildApp();
  return theApp;
}

async function buildApp() {
  const app = express();

  if (config.production) {
    // The host ends HTTPS at one proxy in front of this process, which tells us the visitor's address and scheme.
    app.set('trust proxy', 1);
    app.use((req, res, next) =>
      req.secure ? next() : res.redirect(308, `https://${req.hostname}${req.originalUrl}`),
    );
  }

  app.use(helmet());
  app.use(cors({ origin: config.clientOrigin, credentials: true }));
  app.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(cookieParser());
  app.use(authContext);

  // A signed-in Researcher uploads datasets of up to 5,000 rows; a guest never sends more than a form.
  const guestJson = express.json();
  const memberJson = express.json({ limit: '10mb' });
  app.use((req, res, next) => (req.user ? memberJson : guestJson)(req, res, next));

  for (const name of readdirSync(MODULES)) {
    if (existsSync(new URL(`${name}/routes.js`, MODULES))) {
      app.use('/api', (await import(`./modules/${name}/routes.js`)).default);
    }
  }

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
