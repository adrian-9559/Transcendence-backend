import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { errorHandler } from './common/middleware/error-handler';
import { notFoundHandler } from './common/middleware/not-found';
import { sendOk } from './common/http/respond';
import { healthRouter } from './health/health.routes';
import { apiRouter } from './routes';

export interface RootPayload {
	name: string;
	version: string;
	docs: string;
}

/**
 * Construye la app Express. Va separada de `main.ts` para que los tests
 * e2e puedan levantarla en memoria con `supertest` sin abrir un puerto.
 *
 * El orden de middlewares importa: parser de cuerpo → rutas → 404 →
 * manejador de errores (siempre el último, con 4 argumentos).
 */
export function createApp(): Express {
	const app = express();

	app.disable('x-powered-by');
	app.use(helmet());
	app.use(cors());
	app.use(express.json({ limit: '100kb' }));

	app.get('/', (_req, res) => {
		sendOk<RootPayload>(res, {
			name: 'Transcendence API',
			version: '0.0.1',
			docs: '/api',
		});
	});

	app.use('/health', healthRouter);
	app.use('/api', apiRouter);

	app.use(notFoundHandler());
	app.use(errorHandler);

	return app;
}
