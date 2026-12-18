import 'dotenv/config';
import { migrateSchema } from './database/migrate';
import { closeDb } from './database/client';
import { validateEnv } from './config/env.validation';
import { createApp } from './app';
import { attachChatGateway } from './chat/chat.gateway';
import { attachRaceGateway } from './race/race.gateway';
import { logger } from './common/logger';

/**
 * EN: Migrates the schema and starts the API with the chat and race gateways.
 * ES: Migra el esquema y arranca la API con las pasarelas de chat y carreras.
 * @returns EN: Nothing. / ES: Nada.
 */
async function bootstrap(): Promise<void> {
	const env = validateEnv();

	const report = await migrateSchema();
	logger.log(
		`Migrations: ${report.applied} applied, ${report.pending} pending`,
	);
	if (!report.synced) {
		logger.warn(
			'Database schema is out of date: run the migrations before serving traffic',
		);
	}
	if (env.SUPABASE_SERVICE_ROLE_KEY) {
		logger.log('Admin API enabled (account deletion, user search, enrichment)');
	} else {
		logger.warn(
			'SUPABASE_SERVICE_ROLE_KEY missing: account deletion, user search and profile enrichment will respond 500',
		);
	}

	const app = createApp();
	/**
	 * EN: Logs the listening address once the server is ready.
	 * ES: Registra la dirección de escucha cuando el servidor está listo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	const server = app.listen(env.PORT, () => {
		logger.log(`API listening on http://localhost:${env.PORT}`);
	});
	const chat = attachChatGateway(server);
	const race = attachRaceGateway(server);

	/**
	 * EN: Closes chat, race, server and pool on process signals.
	 * ES: Cierra chat, carreras, servidor y pool ante señales del proceso.
	 * @param signal EN: Received signal name. / ES: Nombre de la señal recibida.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	const shutdown = (signal: string) => {
		logger.log(`${signal} received, shutting down the server`);
		chat.close();
		// Race flush (ended + logros) antes de cerrar servidor y BD.
		void race
			.close()
			.catch(() => undefined)
			.finally(() => {
				server.close(() => {
					void closeDb().finally(() => process.exit(0));
				});
			});
	};
	/**
	 * EN: Forwards SIGINT to the graceful shutdown.
	 * ES: Reenvía SIGINT al apagado ordenado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	process.on('SIGINT', () => shutdown('SIGINT'));
	/**
	 * EN: Forwards SIGTERM to the graceful shutdown.
	 * ES: Reenvía SIGTERM al apagado ordenado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void bootstrap();
