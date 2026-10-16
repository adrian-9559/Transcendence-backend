import {
	chatAuthFrameSchema,
	chatBodySchema,
	chatHistoryQuerySchema,
	chatSendFrameSchema,
} from './chat.model';

describe('chatAuthFrameSchema', () => {
	it('accepts a well-formed auth frame', () => {
		expect(chatAuthFrameSchema.parse({ type: 'auth', token: 'abc' })).toEqual({
			type: 'auth',
			token: 'abc',
		});
	});

	it('rejects missing token, wrong type and extra keys', () => {
		expect(chatAuthFrameSchema.safeParse({ type: 'auth' }).success).toBe(false);
		expect(
			chatAuthFrameSchema.safeParse({ type: 'auth', token: '' }).success,
		).toBe(false);
		expect(
			chatAuthFrameSchema.safeParse({ type: 'login', token: 'abc' }).success,
		).toBe(false);
		expect(
			chatAuthFrameSchema.safeParse({ type: 'auth', token: 'abc', extra: 1 })
				.success,
		).toBe(false);
	});
});

describe('chatSendFrameSchema', () => {
	const to = '22222222-2222-4222-8222-222222222222';

	it('accepts a well-formed send frame', () => {
		expect(
			chatSendFrameSchema.parse({ type: 'send', to, body: 'hola' }),
		).toEqual({ type: 'send', to, body: 'hola' });
	});

	it('rejects bad uuid, empty or oversized body and extra keys', () => {
		expect(
			chatSendFrameSchema.safeParse({ type: 'send', to: 'no-uuid', body: 'x' })
				.success,
		).toBe(false);
		expect(
			chatSendFrameSchema.safeParse({ type: 'send', to, body: '' }).success,
		).toBe(false);
		expect(
			chatSendFrameSchema.safeParse({
				type: 'send',
				to,
				body: 'x'.repeat(1001),
			}).success,
		).toBe(false);
		expect(
			chatSendFrameSchema.safeParse({ type: 'send', to, body: 'x', extra: 1 })
				.success,
		).toBe(false);
	});

	it('accepts a 1000-character body', () => {
		expect(
			chatSendFrameSchema.safeParse({
				type: 'send',
				to,
				body: 'x'.repeat(1000),
			}).success,
		).toBe(true);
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

describe('chatHistoryQuerySchema', () => {
	it('defaults limit to 50', () => {
		expect(chatHistoryQuerySchema.parse({})).toEqual({ limit: 50 });
	});

	it('accepts before and a custom limit', () => {
		expect(
			chatHistoryQuerySchema.parse({
				before: '2024-01-01T00:00:00.000Z',
				limit: '20',
			}),
		).toEqual({ before: '2024-01-01T00:00:00.000Z', limit: 20 });
	});

	it('accepts numeric offsets as Postgres returns them', () => {
		expect(
			chatHistoryQuerySchema.parse({
				before: '2024-01-02T00:00:00.000000+00:00',
			}),
		).toEqual({
			before: '2024-01-02T00:00:00.000000+00:00',
			limit: 50,
		});
	});

	it('rejects bad dates and out-of-range limits', () => {
		expect(chatHistoryQuerySchema.safeParse({ before: 'ayer' }).success).toBe(
			false,
		);
		expect(chatHistoryQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
		expect(chatHistoryQuerySchema.safeParse({ limit: 101 }).success).toBe(
			false,
		);
	});
});
