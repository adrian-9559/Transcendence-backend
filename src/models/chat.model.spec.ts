import {
	chatAuthFrameSchema,
	chatBodySchema,
	chatHistoryQuerySchema,
	chatSendFrameSchema,
} from './chat.model';

/**
 * EN: Test suite for the auth frame schema.
 * ES: Suite de pruebas del esquema del frame de autenticación.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chatAuthFrameSchema', () => {
	/**
	 * EN: Accepts a well-formed auth frame.
	 * ES: Acepta un frame de autenticación bien formado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a well-formed auth frame', () => {
		expect(chatAuthFrameSchema.parse({ type: 'auth', token: 'abc' })).toEqual({
			type: 'auth',
			token: 'abc',
		});
	});

	/**
	 * EN: Rejects missing tokens, wrong types and extra keys.
	 * ES: Rechaza tokens ausentes, tipos erróneos y claves extra.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Test suite for the send frame schema.
 * ES: Suite de pruebas del esquema del frame de envío.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chatSendFrameSchema', () => {
	const to = '22222222-2222-4222-8222-222222222222';

	/**
	 * EN: Accepts a well-formed send frame.
	 * ES: Acepta un frame de envío bien formado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a well-formed send frame', () => {
		expect(
			chatSendFrameSchema.parse({ type: 'send', to, body: 'hola' }),
		).toEqual({ type: 'send', to, body: 'hola' });
	});

	/**
	 * EN: Rejects bad UUIDs, empty or oversized bodies and extra keys.
	 * ES: Rechaza UUID no válidos, cuerpos vacíos o enormes y claves extra.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Accepts a body of exactly 1000 characters.
	 * ES: Acepta un cuerpo de exactamente 1000 caracteres.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Test suite for the message body schema.
 * ES: Suite de pruebas del esquema del cuerpo del mensaje.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chatBodySchema', () => {
	/**
	 * EN: Accepts text between 1 and 1000 characters.
	 * ES: Acepta texto de entre 1 y 1000 caracteres.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts text between 1 and 1000 characters', () => {
		expect(chatBodySchema.safeParse('hola').success).toBe(true);
		expect(chatBodySchema.safeParse('x'.repeat(1000)).success).toBe(true);
		expect(chatBodySchema.safeParse('').success).toBe(false);
		expect(chatBodySchema.safeParse('x'.repeat(1001)).success).toBe(false);
	});
});

/**
 * EN: Test suite for the history query schema.
 * ES: Suite de pruebas del esquema de consulta del historial.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('chatHistoryQuerySchema', () => {
	/**
	 * EN: Defaults the limit to 50.
	 * ES: Fija el límite a 50 por defecto.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('defaults limit to 50', () => {
		expect(chatHistoryQuerySchema.parse({})).toEqual({ limit: 50 });
	});

	/**
	 * EN: Accepts a cursor and a custom limit.
	 * ES: Acepta un cursor y un límite personalizado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts before and a custom limit', () => {
		expect(
			chatHistoryQuerySchema.parse({
				before: '2024-01-01T00:00:00.000Z',
				limit: '20',
			}),
		).toEqual({ before: '2024-01-01T00:00:00.000Z', limit: 20 });
	});

	/**
	 * EN: Accepts numeric offsets as Postgres returns them.
	 * ES: Acepta desplazamientos numéricos tal como los devuelve Postgres.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects bad dates and out-of-range limits.
	 * ES: Rechaza fechas no válidas y límites fuera de rango.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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
