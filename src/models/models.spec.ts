import {
	addFriendSchema,
	avatarEyesSchema,
	avatarShapeSchema,
	chatBodySchema,
	friendIdParamSchema,
	loginRequestSchema,
	logoutRequestSchema,
	registerRequestSchema,
	sessionSchema,
	themeSchema,
	updateSettingsSchema,
	userSchema,
	userSearchQuerySchema,
} from './index';

const validUser = {
	id: '11111111-1111-4111-8111-111111111111',
	email: 'ada@example.com',
	name: 'Ada Lovelace',
	theme: 'violet',
	avatar: { shape: 'Hex flat', eyes: 'Stars', color: 'mono' },
	level: 1,
	avatarUrl: null,
	createdAt: '2024-01-01T00:00:00.000Z',
	lastSignInAt: '2024-06-01T10:00:00.000Z',
};

describe('userSchema', () => {
	it('accepts a complete user', () => {
		expect(userSchema.parse(validUser)).toEqual(validUser);
	});

	it('accepts an empty email (phone-only users)', () => {
		expect(userSchema.parse({ ...validUser, email: '' }).email).toBe('');
	});

	it('accepts a null lastSignInAt', () => {
		expect(
			userSchema.parse({ ...validUser, lastSignInAt: null }).lastSignInAt,
		).toBeNull();
	});

	it('accepts a null name (accounts without one)', () => {
		expect(userSchema.parse({ ...validUser, name: null }).name).toBeNull();
	});

	it('rejects a non-string name', () => {
		expect(userSchema.safeParse({ ...validUser, name: 42 }).success).toBe(
			false,
		);
	});

	it('rejects a non-uuid id', () => {
		expect(userSchema.safeParse({ ...validUser, id: 'abc' }).success).toBe(
			false,
		);
	});

	it('rejects a non-iso createdAt', () => {
		expect(
			userSchema.safeParse({ ...validUser, createdAt: 'ayer' }).success,
		).toBe(false);
	});

	it('rejects an invalid email', () => {
		expect(userSchema.safeParse({ ...validUser, email: 'nope' }).success).toBe(
			false,
		);
	});

	it('accepts null settings (accounts without any)', () => {
		const user = userSchema.parse({ ...validUser, theme: null, avatar: null });
		expect(user.theme).toBeNull();
		expect(user.avatar).toBeNull();
	});

	it('rejects an unknown theme', () => {
		expect(
			userSchema.safeParse({ ...validUser, theme: 'infrared' }).success,
		).toBe(false);
	});

	it('rejects an unknown avatar shape, even with valid casing nearby', () => {
		expect(
			userSchema.safeParse({
				...validUser,
				avatar: { shape: 'Hex Flat', eyes: 'Stars', color: 'mono' },
			}).success,
		).toBe(false);
	});

	it('rejects a partial avatar', () => {
		expect(
			userSchema.safeParse({
				...validUser,
				avatar: { shape: 'Cube', eyes: 'Slant' },
			}).success,
		).toBe(false);
	});
});

describe('settings identifiers', () => {
	it('match the frontend data files exactly', () => {
		// frontend/src/data/themes.ts → ThemeId
		expect(themeSchema.options).toEqual([
			'cyan',
			'magenta',
			'lime',
			'amber',
			'crimson',
			'violet',
			'acid',
			'mono',
		]);
		// frontend/src/data/eye.ts → EYE_SHAPES (ojo: "Hex flat" con espacio)
		expect(avatarShapeSchema.options).toEqual([
			'Circle',
			'Cube',
			'Pill',
			'Hexagon',
			'Hex flat',
			'Star',
			'Heart',
			'Flower',
			'Sun',
			'Diamond',
			'Egg',
			'Ghost',
		]);
		// frontend/src/data/eye.ts → EYE_LOOKS
		expect(avatarEyesSchema.options).toEqual([
			'Slant',
			'Dots',
			'Squares',
			'Almonds',
			'Rings',
			'Hearts',
			'Sparkles',
			'Stars',
			'Diamonds',
		]);
	});
});

describe('updateSettingsSchema', () => {
	it('accepts theme alone', () => {
		expect(updateSettingsSchema.parse({ theme: 'acid' })).toEqual({
			theme: 'acid',
		});
	});

	it('accepts a complete avatar alone', () => {
		expect(
			updateSettingsSchema.parse({
				avatar: { shape: 'Cube', eyes: 'Slant', color: 'violet' },
			}),
		).toEqual({ avatar: { shape: 'Cube', eyes: 'Slant', color: 'violet' } });
	});

	it('accepts both at once', () => {
		expect(
			updateSettingsSchema.parse({
				theme: 'lime',
				avatar: { shape: 'Egg', eyes: 'Diamonds', color: 'acid' },
			}),
		).toEqual({
			theme: 'lime',
			avatar: { shape: 'Egg', eyes: 'Diamonds', color: 'acid' },
		});
	});

	it('rejects an empty body', () => {
		const result = updateSettingsSchema.safeParse({});
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0].message).toBe(
				'At least one setting must be provided',
			);
		}
	});

	it('rejects unknown values and unknown fields', () => {
		expect(
			updateSettingsSchema.safeParse({ theme: 'ultraviolet' }).success,
		).toBe(false);
		expect(
			updateSettingsSchema.safeParse({ theme: 'cyan', motion: 'reduced' })
				.success,
		).toBe(false);
	});
});

describe('sessionSchema', () => {
	const valid = {
		accessToken: 'access',
		refreshToken: 'refresh',
		tokenType: 'bearer',
		expiresIn: 3600,
		expiresAt: 1717236000,
	};

	it('accepts a complete session', () => {
		expect(sessionSchema.parse(valid)).toEqual(valid);
	});

	it('rejects an empty access token', () => {
		expect(sessionSchema.safeParse({ ...valid, accessToken: '' }).success).toBe(
			false,
		);
	});

	it('rejects negative expiresIn', () => {
		expect(sessionSchema.safeParse({ ...valid, expiresIn: -1 }).success).toBe(
			false,
		);
	});
});

describe('loginRequestSchema', () => {
	it('normalizes email casing and whitespace', () => {
		expect(
			loginRequestSchema.parse({
				email: '  Ada@Example.COM ',
				password: 'secreto',
			}),
		).toEqual({ email: 'ada@example.com', password: 'secreto' });
	});

	it('rejects a missing email', () => {
		const res = loginRequestSchema.safeParse({ password: 'secreto' });
		expect(res.success).toBe(false);
	});

	it('rejects a malformed email', () => {
		expect(
			loginRequestSchema.safeParse({ email: 'ada@', password: 'x' }).success,
		).toBe(false);
	});

	it('rejects an empty password', () => {
		expect(
			loginRequestSchema.safeParse({ email: 'ada@example.com', password: '' })
				.success,
		).toBe(false);
	});

	it('rejects unknown fields', () => {
		expect(
			loginRequestSchema.safeParse({
				email: 'ada@example.com',
				password: 'x',
				role: 'admin',
			}).success,
		).toBe(false);
	});

	it('rejects an absurdly long password', () => {
		expect(
			loginRequestSchema.safeParse({
				email: 'ada@example.com',
				password: 'a'.repeat(201),
			}).success,
		).toBe(false);
	});

	it('accepts a username instead of an email', () => {
		expect(
			loginRequestSchema.parse({ username: 'Ada', password: 'x' }),
		).toEqual({ username: 'Ada', password: 'x' });
	});

	it('rejects an empty username', () => {
		expect(
			loginRequestSchema.safeParse({ username: '   ', password: 'x' }).success,
		).toBe(false);
	});

	it('rejects a username longer than 50 characters', () => {
		expect(
			loginRequestSchema.safeParse({ username: 'a'.repeat(51), password: 'x' })
				.success,
		).toBe(false);
	});

	it('rejects both identifier fields at once', () => {
		expect(
			loginRequestSchema.safeParse({
				email: 'ada@example.com',
				username: 'Ada',
				password: 'x',
			}).success,
		).toBe(false);
	});
});

describe('registerRequestSchema', () => {
	const valid = {
		email: 'ada@example.com',
		password: 'Secreto-Seguro1',
		name: 'Ada Lovelace',
	};

	it('accepts a complete request and trims the name', () => {
		expect(
			registerRequestSchema.parse({
				...valid,
				email: '  Ada@Example.COM ',
				name: '  Ada Lovelace  ',
			}),
		).toEqual(valid);
	});

	it('rejects a missing name', () => {
		const withoutName = { email: valid.email, password: valid.password };
		expect(registerRequestSchema.safeParse(withoutName).success).toBe(false);
	});

	it('rejects a blank name', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, name: '   ' }).success,
		).toBe(false);
	});

	it('rejects a name over 50 characters', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, name: 'a'.repeat(51) })
				.success,
		).toBe(false);
	});

	it('rejects unknown fields', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, role: 'admin' }).success,
		).toBe(false);
	});

	it('reuses the login email and password rules', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, email: 'ada@' }).success,
		).toBe(false);
		expect(
			registerRequestSchema.safeParse({ ...valid, password: '' }).success,
		).toBe(false);
	});

	it('accepts a password meeting the policy', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, password: 'Secreto1' })
				.success,
		).toBe(true);
	});

	it.each([
		['abc1D', 'too short'],
		['SECRETO1', 'no lowercase'],
		['secreto1', 'no uppercase'],
		['SecretoSeguro', 'no number'],
	])('rejects a password with %s', (password) => {
		const result = registerRequestSchema.safeParse({ ...valid, password });
		expect(result.success).toBe(false);
	});

	it('reports every unmet password rule', () => {
		const result = registerRequestSchema.safeParse({
			...valid,
			password: 'abc',
		});
		expect(result.success).toBe(false);
		if (result.success) return;
		const messages = result.error.issues.map((issue) => issue.message);
		expect(messages).toEqual(
			expect.arrayContaining([
				'Password must be at least 6 characters long',
				'Password must contain at least one uppercase letter',
				'Password must contain at least one number',
			]),
		);
	});
});

describe('logoutRequestSchema', () => {
	it('defaults a missing scope to local', () => {
		expect(logoutRequestSchema.parse({})).toEqual({ scope: 'local' });
	});

	it('accepts an explicit global scope', () => {
		expect(logoutRequestSchema.parse({ scope: 'global' })).toEqual({
			scope: 'global',
		});
	});

	it('rejects an unknown scope', () => {
		expect(logoutRequestSchema.safeParse({ scope: 'others' }).success).toBe(
			false,
		);
	});

	it('rejects unknown fields', () => {
		expect(
			logoutRequestSchema.safeParse({ scope: 'local', all: true }).success,
		).toBe(false);
	});
});

describe('addFriendSchema', () => {
	it('accepts a UUID friendId', () => {
		expect(
			addFriendSchema.parse({
				friendId: '22222222-2222-4222-8222-222222222222',
			}),
		).toEqual({ friendId: '22222222-2222-4222-8222-222222222222' });
	});

	it('rejects a missing, malformed or extra field', () => {
		expect(addFriendSchema.safeParse({}).success).toBe(false);
		expect(addFriendSchema.safeParse({ friendId: 'no-uuid' }).success).toBe(
			false,
		);
		expect(
			addFriendSchema.safeParse({
				friendId: '22222222-2222-4222-8222-222222222222',
				extra: true,
			}).success,
		).toBe(false);
	});
});

describe('friendIdParamSchema', () => {
	it('accepts a UUID userId', () => {
		expect(
			friendIdParamSchema.parse({
				userId: '22222222-2222-4222-8222-222222222222',
			}),
		).toEqual({ userId: '22222222-2222-4222-8222-222222222222' });
	});

	it('rejects a malformed userId', () => {
		expect(friendIdParamSchema.safeParse({ userId: 'no-uuid' }).success).toBe(
			false,
		);
	});
});

describe('chatBodySchema', () => {
	it('accepts text between 1 and 1000 characters', () => {
		expect(chatBodySchema.safeParse('hola').success).toBe(true);
		expect(chatBodySchema.safeParse('x'.repeat(1000)).success).toBe(true);
		expect(chatBodySchema.safeParse('').success).toBe(false);
		expect(chatBodySchema.safeParse('x'.repeat(1001)).success).toBe(false);
	});
});

describe('userSearchQuerySchema', () => {
	it('accepts text with default limit', () => {
		expect(userSearchQuerySchema.parse({ search: 'grace' })).toEqual({
			search: 'grace',
			limit: 20,
		});
	});

	it('trims the search text', () => {
		expect(userSearchQuerySchema.parse({ search: '  grace  ' }).search).toBe(
			'grace',
		);
	});

	it('rejects text shorter than 2 characters', () => {
		expect(userSearchQuerySchema.safeParse({ search: 'g' }).success).toBe(
			false,
		);
		expect(userSearchQuerySchema.safeParse({ search: '  ' }).success).toBe(
			false,
		);
	});

	it('caps text at 40 characters', () => {
		expect(
			userSearchQuerySchema.safeParse({ search: 'a'.repeat(40) }).success,
		).toBe(true);
		const tooLong = userSearchQuerySchema.safeParse({
			search: 'a'.repeat(41),
		});
		expect(tooLong.success).toBe(false);
		if (!tooLong.success) {
			expect(tooLong.error.issues[0].message).toBe(
				'Search text must be at most 40 characters long',
			);
		}
	});

	it('rejects limits outside 1-50', () => {
		expect(
			userSearchQuerySchema.safeParse({ search: 'grace', limit: 0 }).success,
		).toBe(false);
		expect(
			userSearchQuerySchema.safeParse({ search: 'grace', limit: 51 }).success,
		).toBe(false);
		expect(
			userSearchQuerySchema.safeParse({ search: 'grace', limit: '10' }).success,
		).toBe(true);
	});
});
