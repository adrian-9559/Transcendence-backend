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
	or: jest.Mock;
	maybeSingle: jest.Mock;
	insert: jest.Mock;
	update: jest.Mock;
	remove: jest.Mock;
	upsert: jest.Mock;
	single: jest.Mock;
	inFilter: jest.Mock;
	lt: jest.Mock;
	order: jest.Mock;
	limit: jest.Mock;
	setOrResult: (result: { data: unknown; error: unknown }) => void;
	setEqResult: (result: { data: unknown; error: unknown }) => void;
}

/**
 * Doble de la cadena PostgREST (`from().select().eq().maybeSingle()`,
 * `from().upsert().select().single()`, `select().or()`,
 * `select().eq().lt().order().limit()`, `insert()/update()/delete()`
 * encadenados y `select().in()`). Sin fila por defecto (`data: null`).
 *
 * `or()` es terminal en unas consultas y encadenable en otras, así que
 * devuelve un thenable con `maybeSingle`: `await or()` resuelve lo
 * fijado con `setOrResult`, y `or().maybeSingle()` usa ese mock.
 */
export function stubProfilesTable(): ProfilesTableStub {
	const maybeSingle = jest.fn().mockResolvedValue({ data: null, error: null });
	const single = jest.fn();
	const inFilter = jest.fn().mockResolvedValue({ data: null, error: null });
	const select: jest.Mock = jest.fn(() => ({
		eq,
		or,
		maybeSingle,
		single,
		in: inFilter,
	}));
	let eqResult: { data: unknown; error: unknown } = {
		data: null,
		error: null,
	};
	const eq: jest.Mock = jest.fn(() => ({
		eq,
		select,
		maybeSingle,
		single,
		lt,
		then: (resolve: (value: unknown) => void) => resolve(eqResult),
	}));
	let orResult: { data: unknown; error: unknown } = {
		data: null,
		error: null,
	};
	const limit = jest.fn().mockResolvedValue({ data: [], error: null });
	const order: jest.Mock = jest.fn(() => ({ limit }));
	const lt: jest.Mock = jest.fn(() => ({ order }));
	const or = jest.fn(() => ({
		eq,
		maybeSingle,
		lt,
		then: (resolve: (value: unknown) => void) => resolve(orResult),
	}));
	const insert = jest.fn(() => ({ select }));
	const update = jest.fn(() => ({ eq }));
	const remove = jest.fn(() => ({ or, eq }));
	const upsert = jest.fn(() => ({ select }));
	const from = jest.fn(() => ({
		select,
		insert,
		update,
		delete: remove,
		upsert,
		in: inFilter,
	}));
	const setOrResult = (result: { data: unknown; error: unknown }) => {
		orResult = result;
	};
	const setEqResult = (result: { data: unknown; error: unknown }) => {
		eqResult = result;
	};
	return {
		client: { from },
		from,
		select,
		eq,
		or,
		maybeSingle,
		insert,
		update,
		remove,
		upsert,
		single,
		inFilter,
		lt,
		order,
		limit,
		setOrResult,
		setEqResult,
	};
}

export const profileRowFixture = {
	theme: 'violet',
	avatar_shape: 'Hex flat',
	avatar_eyes: 'Stars',
};
