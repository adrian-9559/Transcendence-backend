import {
	asAdmin,
	asUser,
	createAuthUser,
	createTestDatabase,
} from '../testing/pglite';
import type { TestDatabase } from '../testing/pglite';
import { logger } from '../common/logger';
import {
	DEFAULT_LEVEL,
	ensureProfileRow,
	findProfile,
	findProfilesMany,
	mapProfileError,
	saveProfileName,
	saveSettings,
	setAvatarUrl,
	setLevel,
	toProfileView,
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

	describe('findProfile', () => {
		it('reads the stored row through RLS scoping', async () => {
			await testDb.sql`insert into profiles
				(user_id, name, theme, avatar_shape, avatar_eyes, avatar_color, level)
				values (${ME}, 'Ada', 'violet', 'Hex flat', 'Stars', 'magenta', 3)`;

			const view = await asUser(testDb, ME, (db) => findProfile(db, ME));

			expect(view).toEqual({
				name: 'Ada',
				theme: 'violet',
				avatar: { shape: 'Hex flat', eyes: 'Stars', color: 'magenta' },
				avatarUrl: null,
				level: 3,
			});
		});

		it('returns defaults when the account has no row yet', async () => {
			const view = await asUser(testDb, ME, (db) => findProfile(db, ME));

			expect(view).toEqual({
				name: null,
				theme: null,
				avatar: null,
				avatarUrl: null,
				level: DEFAULT_LEVEL,
			});
		});

		it('does not see the row of another user (RLS)', async () => {
			await testDb.sql`insert into profiles (user_id, theme, avatar_shape, avatar_eyes)
				values (${THEM}, 'violet', 'Hex flat', 'Stars')`;

			const view = await asUser(testDb, ME, (db) => findProfile(db, ME));

			expect(view.theme).toBeNull();
			expect(view.level).toBe(DEFAULT_LEVEL);
		});

		it('reads the avatar photo as a public URL', async () => {
			await testDb.sql`insert into profiles (user_id, avatar_url)
				values (${ME}, ${ME.concat('/foto.png')})`;

			const view = await asUser(testDb, ME, (db) => findProfile(db, ME));

			expect(view.avatarUrl).toContain(`/avatars/${ME}/foto.png`);
		});
	});

	describe('toProfileView', () => {
		it('nulls out values outside the contract instead of failing', () => {
			expect(
				toProfileView({
					name: 'Ada',
					theme: 'infrared',
					avatarShape: 'Octagon',
					avatarEyes: 'Dots',
					avatarColor: 'infrared',
					avatarUrl: null,
					level: 2,
				}),
			).toEqual({
				name: 'Ada',
				theme: null,
				avatar: null,
				avatarUrl: null,
				level: 2,
			});
		});

		it('drops the avatar when only one half is present', () => {
			expect(
				toProfileView({
					name: null,
					theme: 'lime',
					avatarShape: 'Cube',
					avatarEyes: null,
					avatarColor: null,
					avatarUrl: null,
					level: 1,
				}),
			).toEqual({
				name: null,
				theme: 'lime',
				avatar: null,
				avatarUrl: null,
				level: 1,
			});
		});

		it('defaults the color of old rows without one', () => {
			expect(
				toProfileView({
					name: null,
					theme: null,
					avatarShape: 'Cube',
					avatarEyes: 'Slant',
					avatarColor: null,
					avatarUrl: null,
					level: 1,
				}).avatar,
			).toEqual({ shape: 'Cube', eyes: 'Slant', color: 'mono' });
		});

		it('clamps an invalid level to the default', () => {
			expect(
				toProfileView({
					name: null,
					theme: null,
					avatarShape: null,
					avatarEyes: null,
					avatarColor: null,
					avatarUrl: null,
					level: 0,
				}).level,
			).toBe(DEFAULT_LEVEL);
		});
	});

	describe('findProfilesMany', () => {
		it('returns defaults for every id without querying', async () => {
			const views = await asUser(testDb, ME, (db) =>
				findProfilesMany(db, [ME]),
			);

			expect(views.size).toBe(1);
			expect(views.get(ME)?.level).toBe(DEFAULT_LEVEL);
		});

		it('maps rows by user id, deduplicating the filter', async () => {
			await testDb.sql`insert into profiles (user_id, theme, avatar_shape, avatar_eyes, avatar_color)
				values (${ME}, 'cyan', 'Circle', 'Dots', 'lime')`;
			await testDb.sql`insert into profiles (user_id, theme, avatar_shape, avatar_eyes)
				values (${THEM}, 'lime', 'Star', 'Rings')`;

			// Con `service_role`: la RLS solo deja leer la fila propia y
			// esta consulta se usa para enriquecer el perfil de otros.
			const views = await asAdmin(testDb, (db) =>
				findProfilesMany(db, [ME, THEM, ME]),
			);

			expect(views.size).toBe(2);
			expect(views.get(ME)?.avatar).toEqual({
				shape: 'Circle',
				eyes: 'Dots',
				color: 'lime',
			});
			expect(views.get(THEM)?.avatar).toEqual({
				shape: 'Star',
				eyes: 'Rings',
				color: 'mono',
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
					avatar: { shape: 'Cube', eyes: 'Rings', color: 'lime' },
				}),
			);

			const settings = await asUser(testDb, ME, (db) =>
				saveSettings(db, ME, { theme: 'crimson' }),
			);

			expect(settings).toEqual({
				theme: 'crimson',
				avatar: { shape: 'Cube', eyes: 'Rings', color: 'lime' },
			});
			const rows = await testDb.sql<{ theme: string }[]>`
				select theme from profiles where user_id = ${ME}
			`;
			// Una sola fila: el upsert actualizó, no insertó otra.
			expect(rows).toHaveLength(1);
		});

		it('keeps name, level and photo when only settings arrive', async () => {
			await asUser(testDb, ME, (db) => saveProfileName(db, ME, 'Ada'));
			await asUser(testDb, ME, (db) => setLevel(db, ME, 4));
			await asUser(testDb, ME, (db) => setAvatarUrl(db, ME, `${ME}/foto.png`));

			await asUser(testDb, ME, (db) =>
				saveSettings(db, ME, { theme: 'amber' }),
			);

			const view = await asUser(testDb, ME, (db) => findProfile(db, ME));
			expect(view.name).toBe('Ada');
			expect(view.level).toBe(4);
			expect(view.avatarUrl).toContain('foto.png');
		});

		it('rejects a value outside the enum (CHECK de la tabla)', async () => {
			await expect(
				asUser(testDb, ME, (db) =>
					saveSettings(db, ME, { theme: 'infrared' as never }),
				),
			).rejects.toThrow();
		});
	});

	describe('name, level and photo writers', () => {
		it('saveProfileName stores the name without touching settings', async () => {
			await asUser(testDb, ME, (db) =>
				saveSettings(db, ME, { theme: 'amber' }),
			);
			await asUser(testDb, ME, (db) => saveProfileName(db, ME, 'Ada'));

			const view = await asUser(testDb, ME, (db) => findProfile(db, ME));
			expect(view.name).toBe('Ada');
			expect(view.theme).toBe('amber');
		});

		it('setLevel stores the level without touching settings', async () => {
			await asUser(testDb, ME, (db) =>
				saveSettings(db, ME, { theme: 'amber' }),
			);
			expect(await asUser(testDb, ME, (db) => setLevel(db, ME, 5))).toBe(5);

			const view = await asUser(testDb, ME, (db) => findProfile(db, ME));
			expect(view.level).toBe(5);
			expect(view.theme).toBe('amber');
		});

		it('setAvatarUrl stores and clears the photo path', async () => {
			await asUser(testDb, ME, (db) => setAvatarUrl(db, ME, `${ME}/foto.png`));
			let view = await asUser(testDb, ME, (db) => findProfile(db, ME));
			expect(view.avatarUrl).toContain('foto.png');

			await asUser(testDb, ME, (db) => setAvatarUrl(db, ME, null));
			view = await asUser(testDb, ME, (db) => findProfile(db, ME));
			expect(view.avatarUrl).toBeNull();
		});

		it('ensureProfileRow creates the row and never overwrites it', async () => {
			await asUser(testDb, ME, (db) => ensureProfileRow(db, ME, 'Ada'));
			let view = await asUser(testDb, ME, (db) => findProfile(db, ME));
			expect(view.name).toBe('Ada');
			expect(view.level).toBe(DEFAULT_LEVEL);

			await asUser(testDb, ME, (db) => setLevel(db, ME, 5));
			await asUser(testDb, ME, (db) => ensureProfileRow(db, ME, 'Otro'));
			view = await asUser(testDb, ME, (db) => findProfile(db, ME));
			expect(view.level).toBe(5);
			expect(view.name).toBe('Ada');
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
