import 'dotenv/config';
import { syncSchema } from './database/schema-sync';
import { validateEnv } from './config/env.validation';
import { createApp } from './app';
import { attachChatGateway } from './chat/chat.gateway';
import { logger } from './common/logger';

async function bootstrap(): Promise<void> {
	const env = validateEnv(); // fail-fast si falta SUPABASE_URL / SUPABASE_ANON_KEY

	const report = await syncSchema();
	logger.log(
		`Schema sync: ${report.checked} checked, ${report.created.length} created`,
	);

	const app = createApp();
	const server = app.listen(env.PORT, () => {
		logger.log(`API listening on http://localhost:${env.PORT}`);
	});
	const chat = attachChatGateway(server);

	const shutdown = (signal: string) => {
		logger.log(`${signal} received, shutting down the server`);
		chat.close();
		server.close(() => process.exit(0));
	};
	process.on('SIGINT', () => shutdown('SIGINT'));
	process.on('SIGTERM', () => shutdown('SIGTERM'));
}

void bootstrap();
