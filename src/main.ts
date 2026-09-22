import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { validateEnv } from './config/env.validation';
import { SchemaSyncService } from './database/schema-sync.service';

async function bootstrap() {
	const env = validateEnv(); // fail-fast si falta SUPABASE_URL / SUPABASE_ANON_KEY
	const app = await NestFactory.create(AppModule);
	const report = await app.get(SchemaSyncService).sync();
	new Logger('Bootstrap').log(
		`Schema sync: ${report.checked} checked, ${report.created.length} created`,
	);
	await app.listen(env.PORT);
}
void bootstrap();
