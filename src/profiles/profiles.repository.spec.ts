import {
	asAdmin,
	asUser,
	createAuthUser,
	createTestDatabase,
} from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { logger } from '../common/logger';
import {
	findSettings,
	findSettingsMany,
	mapProfileError,
	saveSettings,
	toUserSettings,
} from './profiles.repository';

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';

/**
 * Tests contra **PGlite**: Postgres de verdad (WebAssembly), con las
 * mismas políticas RLS que producción. No hay dobles: lo que se
 * comprueba es el SQL que se ejecuta y el aislamiento real entre
 * usuarios.
 */
describe('profiles.repository', () => {
	let testDb: TestDatabase;

	beforeAll(async () => {
		testDb = await createTestDatabase();
		await createAuthUser(testDb.sql, ME);
		await createAuthUser(testDb.sql, THEM);
	});

	afterAll(async () => {
		await testDb.close();
	});

	beforeEach(async () => {
		jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
		await testDb.sql`delete from profiles`;
	});

	afterEach(() => {
		jest.restoreAllMocks();
	});

	describe('findSettings', () => {
		it('reads the stored row through RLS scoping', async () => {
			await testDb.sql`insert into profiles (user_id, theme, avatar_shape, avatar_eyes)
				values (${ME}, 'violet', 'Hex flat', 'Stars')`;

			const settings = await asUser(testDb, ME, (db) => findSettings(db, ME));

			expect(settings).toEqual({
				theme: 'violet',
				avatar: { shape: 'Hex flat', eyes: 'Stars' },
			});
		});

		it('returns nulls when the account has no row yet', async () => {
			const settings = await asUser(testDb, ME, (db) => findSettings(db, ME));

			expect(settings).toEqual({ theme: null, avatar: null });
		});

		it('does not see the row of another user (RLS)', async () => {
			await testDb.sql`insert into profiles (user_id, theme, avatar_shape, avatar_eyes)
				values (${THEM}, 'violet', 'Hex flat', 'Stars')`;

			const settings = await asUser(testDb, ME, (db) => findSettings(db, ME));

			expect(settings).toEqual({ theme: null, avatar: null });
		});
	});

	describe('toUserSettings', () => {
		it('nulls out values outside the contract instead of failing', () => {
			expect(
				toUserSettings({
					theme: 'infrared',
					avatarShape: 'Octagon',
					avatarEyes: 'Dots',
				}),
			).toEqual({ theme: null, avatar: null });
		});

		it('drops the avatar when only one half is present', () => {
			expect(
				toUserSettings({
					theme: 'lime',
					avatarShape: 'Cube',
					avatarEyes: null,
				}),
			).toEqual({ theme: 'lime', avatar: null });
		});
	});

	describe('findSettingsMany', () => {
		it('returns an empty map without ids and without querying', async () => {
			const settings = await asUser(testDb, ME, (db) =>
				findSettingsMany(db, []),
			);

			expect(settings.size).toBe(0);
		});

		it('maps rows by user id, deduplicating the filter', async () => {
			await testDb.sql`insert into profiles (user_id, theme, avatar_shape, avatar_eyes)
				values (${ME}, 'cyan', 'Circle', 'Dots')`;
			await testDb.sql`insert into profiles (user_id, theme, avatar_shape, avatar_eyes)
				values (${THEM}, 'lime', 'Star', 'Rings')`;

			// Con `service_role`: la RLS solo deja leer la fila propia y
			// esta consulta se usa para enriquecer el perfil de otros.
			const settings = await asAdmin(testDb, (db) =>
				findSettingsMany(db, [ME, THEM, ME]),
			);

			expect(settings.size).toBe(2);
			expect(settings.get(ME)).toEqual({
				theme: 'cyan',
				avatar: { shape: 'Circle', eyes: 'Dots' },
			});
			expect(settings.get(THEM)).toEqual({
				theme: 'lime',
				avatar: { shape: 'Star', eyes: 'Rings' },
			});
		});
	});

	describe('saveSettings', () => {
		it('creates the row on first save', async () => {
			const settings = await asUser(testDb, ME, (db) =>
				saveSettings(db, ME, { theme: 'amber' }),
			);

			expect(settings.theme).toBe('amber');
			expect(settings.avatar).toBeNull();
			const rows = await testDb.sql<{ theme: string }[]>`
				select theme from profiles where user_id = ${ME}
			`;
			expect(rows).toHaveLength(1);
		});

		it('upserts the merged row: a partial PATCH keeps the rest', async () => {
			await asUser(testDb, ME, (db) =>
				saveSettings(db, ME, {
					theme: 'amber',
					avatar: { shape: 'Cube', eyes: 'Rings' },
				}),
			);

			const settings = await asUser(testDb, ME, (db) =>
				saveSettings(db, ME, { theme: 'crimson' }),
			);

			expect(settings).toEqual({
				theme: 'crimson',
				avatar: { shape: 'Cube', eyes: 'Rings' },
			});
			const rows = await testDb.sql<{ theme: string }[]>`
				select theme from profiles where user_id = ${ME}
			`;
			// Una sola fila: el upsert actualizó, no insertó otra.
			expect(rows).toHaveLength(1);
		});

		it('rejects a value outside the enum (CHECK de la tabla)', async () => {
			await expect(
				asUser(testDb, ME, (db) =>
					saveSettings(db, ME, { theme: 'infrared' as never }),
				),
			).rejects.toThrow();
		});
	});

	describe('mapProfileError', () => {
		it('hides engine details behind a generic message', () => {
			const error = mapProfileError(
				Object.assign(new Error('relation "profiles" does not exist'), {
					code: '42P01',
				}),
				'read',
			);

			expect(error.status).toBe(500);
			expect(error.message).toBe('User settings are unavailable');
			expect(error.message).not.toContain('relation');
		});

		it('turns a rejected RLS into a 401', () => {
			const error = mapProfileError(
				Object.assign(new Error('permission denied for table profiles'), {
					code: '42501',
				}),
				'read',
			);

			expect(error.status).toBe(401);
			expect(error.message).toBe('Invalid or expired token');
		});
	});
});
