import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { Server } from 'http';
import request from 'supertest';
import { AppModule } from '../src/app.module';

/**
 * Boots the real app. Requires SUPABASE_URL + SUPABASE_ANON_KEY
 * (loaded from .env via dotenv in jest-e2e config). Skipped without
 * credentials so CI without secrets stays green.
 */
const hasEnv = !!process.env.SUPABASE_URL && !!process.env.SUPABASE_ANON_KEY;
const describeIf = hasEnv ? describe : describe.skip;

describeIf('Health (e2e)', () => {
	let app: INestApplication;

	beforeAll(async () => {
		const moduleFixture: TestingModule = await Test.createTestingModule({
			imports: [AppModule],
		}).compile();
		app = moduleFixture.createNestApplication();
		await app.init();
	});

	afterAll(async () => {
		await app.close();
	});

	it('/health (GET)', () =>
		request(app.getHttpServer() as Server)
			.get('/health')
			.expect(200)
			.expect({ status: 'ok', supabase: 'connected' }));
});
