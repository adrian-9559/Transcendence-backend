import {
	loginRequestSchema,
	logoutRequestSchema,
	registerRequestSchema,
	sessionSchema,
	userSchema,
} from './index';

const validUser = {
	id: '11111111-1111-4111-8111-111111111111',
	email: 'ada@example.com',
	name: 'Ada Lovelace',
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
