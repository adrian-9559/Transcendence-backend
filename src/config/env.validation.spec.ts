import { validateEnv } from './env.validation';

const valid = {
	SUPABASE_URL: 'https://test.supabase.co',
	SUPABASE_ANON_KEY: 'test-key',
	SUPABASE_DB_URL: 'postgresql://postgres:pass@host:6543/postgres',
	PORT: '3000',
};

describe('validateEnv', () => {
	it('accepts a valid env', () => {
		expect(validateEnv({ ...valid })).toMatchObject({
			SUPABASE_URL: valid.SUPABASE_URL,
			PORT: 3000,
		});
	});

	it('rejects an invalid SUPABASE_URL', () => {
		expect(() => validateEnv({ ...valid, SUPABASE_URL: 'not-a-url' })).toThrow(
			/SUPABASE_URL/,
		);
	});

	it('rejects a missing SUPABASE_ANON_KEY', () => {
		const rest: Record<string, string | undefined> = { ...valid };
		delete rest.SUPABASE_ANON_KEY;
		expect(() => validateEnv(rest)).toThrow(/SUPABASE_ANON_KEY/);
	});

	it('defaults DB_SYNC to false', () => {
		const env = validateEnv({ ...valid });
		expect(env.DB_SYNC).toBe(false);
	});

	it('requires SUPABASE_DB_URL: sin ella no hay base de datos', () => {
		const rest: Record<string, string | undefined> = { ...valid };
		delete rest.SUPABASE_DB_URL;
		expect(() => validateEnv(rest)).toThrow(/SUPABASE_DB_URL/);
	});

	it('defaults SUPABASE_SERVICE_ROLE_KEY to undefined', () => {
		expect(validateEnv({ ...valid }).SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
	});

	it('accepts a SUPABASE_SERVICE_ROLE_KEY when present', () => {
		expect(
			validateEnv({ ...valid, SUPABASE_SERVICE_ROLE_KEY: 'service-key' })
				.SUPABASE_SERVICE_ROLE_KEY,
		).toBe('service-key');
	});

	it('parses DB_SYNC=true as boolean true', () => {
		expect(validateEnv({ ...valid, DB_SYNC: 'true' })).toMatchObject({
			DB_SYNC: true,
		});
	});

	it('rejects a SUPABASE_DB_URL without postgresql:// scheme', () => {
		expect(() =>
			validateEnv({ ...valid, SUPABASE_DB_URL: 'https://x.supabase.co' }),
		).toThrow(/SUPABASE_DB_URL/);
	});

	it('defaults CORS_ORIGIN to an empty allow-list', () => {
		expect(validateEnv({ ...valid }).CORS_ORIGIN).toEqual([]);
	});

	it('parses CORS_ORIGIN as a trimmed origin list', () => {
		expect(
			validateEnv({
				...valid,
				CORS_ORIGIN: 'https://a.example.com, https://b.example.com/',
			}).CORS_ORIGIN,
		).toEqual(['https://a.example.com', 'https://b.example.com']);
	});

	it('defaults FRONTEND_URL to an empty string', () => {
		expect(validateEnv({ ...valid }).FRONTEND_URL).toBe('');
	});

	it('accepts an empty FRONTEND_URL (variable sin configurar)', () => {
		expect(validateEnv({ ...valid, FRONTEND_URL: '' }).FRONTEND_URL).toBe('');
	});

	it('strips the trailing slash of FRONTEND_URL', () => {
		expect(
			validateEnv({ ...valid, FRONTEND_URL: 'https://web.example.com/' })
				.FRONTEND_URL,
		).toBe('https://web.example.com');
	});

	it('rejects a FRONTEND_URL that is not a URL', () => {
		expect(() =>
			validateEnv({ ...valid, FRONTEND_URL: 'web.example.com' }),
		).toThrow(/FRONTEND_URL/);
	});
});
