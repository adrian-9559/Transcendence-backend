import type { Session, User } from '@supabase/supabase-js';

/**
 * Doubles de Supabase Auth para los tests. No tocan la red: los tests
 * unitarios inyectan estos objetos y los e2e los usan cuando no hay
 * credenciales reales en el entorno.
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
	updated_at: '2024-06-01T10:00:00.000Z',
} as unknown as User;

export const supabaseSessionFixture = {
	access_token: 'access-token-abc',
	refresh_token: 'refresh-token-xyz',
	token_type: 'bearer',
	expires_in: 3600,
	expires_at: 1717236000,
	user: supabaseUserFixture,
} as unknown as Session;

export interface ProfilesTableStub {
	client: { from: jest.Mock };
	from: jest.Mock;
	select: jest.Mock;
	eq: jest.Mock;
	maybeSingle: jest.Mock;
	upsert: jest.Mock;
	single: jest.Mock;
}

/**
 * Doble de la cadena PostgREST (`from().select().eq().maybeSingle()` y
 * `from().upsert().select().single()`). Sin fila por defecto
 * (`data: null`), como una cuenta sin ajustes guardados.
 */
export function stubProfilesTable(): ProfilesTableStub {
	const maybeSingle = jest.fn().mockResolvedValue({ data: null, error: null });
	const single = jest.fn();
	const eq = jest.fn(() => ({ maybeSingle }));
	const select = jest.fn(() => ({ eq, single }));
	const upsert = jest.fn(() => ({ select }));
	const from = jest.fn(() => ({ select, upsert }));
	return { client: { from }, from, select, eq, maybeSingle, upsert, single };
}

export const profileRowFixture = {
	theme: 'violet',
	avatar_shape: 'Hex flat',
	avatar_eyes: 'Stars',
};
