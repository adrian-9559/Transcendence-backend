import type { Session, User } from '@supabase/supabase-js';

/**
 * Doubles de Supabase Auth para los tests. No tocan la red: los tests
 * unitarios inyectan estos objetos y los e2e los usan cuando no hay
 * credenciales reales en el entorno.
 *
 * La base de datos **no** se dobla aquí: los tests contra datos usan
 * PGlite (Postgres de verdad) en `src/testing/pglite.ts`.
 */
export const supabaseUserFixture = {
	id: '11111111-1111-4111-8111-111111111111',
	aud: 'authenticated',
	role: 'authenticated',
	email: 'ada@example.com',
	email_confirmed_at: '2024-01-01T00:00:00.000Z',
	phone: '',
	confirmation_sent_at: '2024-01-01T00:00:00.000Z',
	confirmed_at: '2024-01-01T00:00:00.000Z',
	last_sign_in_at: '2024-06-01T10:00:00.000Z',
	app_metadata: { provider: 'email', providers: ['email'] },
	user_metadata: {},
	identities: [],
	created_at: '2024-01-01T00:00:00.000Z',
	updated_at: '2024-01-01T00:00:00.000Z',
} as unknown as User;

export const supabaseSessionFixture = {
	access_token: 'access-token-abc',
	refresh_token: 'refresh-token-xyz',
	token_type: 'bearer',
	expires_in: 3600,
	expires_at: 1717236000,
	user: supabaseUserFixture,
} as unknown as Session;
