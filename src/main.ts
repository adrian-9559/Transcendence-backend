import 'dotenv/config';
import { migrateSchema } from './database/migrate';
import { closeDb } from './database/client';
import { validateEnv } from './config/env.validation';
import { createApp } from './app';
import { attachChatGateway } from './chat/chat.gateway';
import { logger } from './common/logger';

async function bootstrap(): Promise<void> {
	const env = validateEnv(); // fail-fast si falta SUPABASE_URL / SUPABASE_ANON_KEY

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
	const server = app.listen(env.PORT, () => {
		logger.log(`API listening on http://localhost:${env.PORT}`);
	});
	const chat = attachChatGateway(server);

	const shutdown = (signal: string) => {
		logger.log(`${signal} received, shutting down the server`);
		chat.close();
		server.close(() => {
			void closeDb().finally(() => process.exit(0));
		});
	};
	process.on('SIGINT', () => shutdown('SIGINT'));
	process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void bootstrap();
