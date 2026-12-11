import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { errorHandler } from './common/middleware/error-handler';
import { notFoundHandler } from './common/middleware/not-found';
import { sendOk } from './common/http/respond';
import { validateEnv } from './config/env.validation';
import { healthRouter } from './health/health.routes';
import { apiRouter } from './routes';

export interface RootPayload {
	name: string;
	version: string;
	docs: string;
}

/**
 * EN: Builds the Express app without opening any port.
 * ES: Construye la app Express sin abrir ningún puerto.
 * @returns EN: Configured Express application. / ES: Aplicación Express configurada.
 */
export function createApp(): Express {
	const app = express();
	const env = validateEnv();

	app.disable('x-powered-by');
	app.use(helmet());
	app.use(
		cors(
			env.CORS_ORIGIN.length > 0
				? { origin: env.CORS_ORIGIN, credentials: true }
				: undefined,
		),
	);
	app.use(express.json({ limit: '100kb' }));

	/**
	 * EN: Serves the API root payload.
	 * ES: Sirve el contenido de la raíz de la API.
	 * @param _req EN: Unused request. / ES: Petición no usada.
	 * @param res EN: Express response. / ES: Respuesta de Express.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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
