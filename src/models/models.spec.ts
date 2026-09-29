import { loginRequestSchema, sessionSchema, userSchema } from './index';

const validUser = {
	id: '11111111-1111-4111-8111-111111111111',
	email: 'ada@example.com',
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
