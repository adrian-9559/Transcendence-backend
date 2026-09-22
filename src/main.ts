import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { validateEnv } from './config/env.validation';

async function bootstrap() {
	const env = validateEnv(); // fail-fast si falta SUPABASE_URL / SUPABASE_ANON_KEY
	const app = await NestFactory.create(AppModule);
	await app.listen(env.PORT);
}
void bootstrap();
