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

/**
 * EN: Test suite for the user schema.
 * ES: Suite de pruebas del esquema de usuario.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('userSchema', () => {
	/**
	 * EN: Accepts a complete user.
	 * ES: Acepta un usuario completo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a complete user', () => {
		expect(userSchema.parse(validUser)).toEqual(validUser);
	});

	/**
	 * EN: Accepts an empty email for phone-only users.
	 * ES: Acepta un email vacío para usuarios solo de teléfono.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts an empty email (phone-only users)', () => {
		expect(userSchema.parse({ ...validUser, email: '' }).email).toBe('');
	});

	/**
	 * EN: Accepts a null lastSignInAt.
	 * ES: Acepta un lastSignInAt nulo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a null lastSignInAt', () => {
		expect(
			userSchema.parse({ ...validUser, lastSignInAt: null }).lastSignInAt,
		).toBeNull();
	});

	/**
	 * EN: Accepts a null name for accounts without one.
	 * ES: Acepta un nombre nulo en cuentas sin nombre.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a null name (accounts without one)', () => {
		expect(userSchema.parse({ ...validUser, name: null }).name).toBeNull();
	});

	/**
	 * EN: Rejects a non-string name.
	 * ES: Rechaza un nombre que no es cadena.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a non-string name', () => {
		expect(userSchema.safeParse({ ...validUser, name: 42 }).success).toBe(
			false,
		);
	});

	/**
	 * EN: Rejects a non-UUID id.
	 * ES: Rechaza un id que no es UUID.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a non-uuid id', () => {
		expect(userSchema.safeParse({ ...validUser, id: 'abc' }).success).toBe(
			false,
		);
	});

	/**
	 * EN: Rejects a non-ISO createdAt.
	 * ES: Rechaza un createdAt que no es ISO.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a non-iso createdAt', () => {
		expect(
			userSchema.safeParse({ ...validUser, createdAt: 'ayer' }).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects an invalid email.
	 * ES: Rechaza un email no válido.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an invalid email', () => {
		expect(userSchema.safeParse({ ...validUser, email: 'nope' }).success).toBe(
			false,
		);
	});

	/**
	 * EN: Accepts null settings for accounts without any.
	 * ES: Acepta ajustes nulos en cuentas sin ninguno.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts null settings (accounts without any)', () => {
		const user = userSchema.parse({ ...validUser, theme: null, avatar: null });
		expect(user.theme).toBeNull();
		expect(user.avatar).toBeNull();
	});

	/**
	 * EN: Rejects an unknown theme.
	 * ES: Rechaza un tema desconocido.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an unknown theme', () => {
		expect(
			userSchema.safeParse({ ...validUser, theme: 'infrared' }).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects an unknown avatar shape despite nearby valid casing.
	 * ES: Rechaza una forma de avatar desconocida aunque el casing cercano valga.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an unknown avatar shape, even with valid casing nearby', () => {
		expect(
			userSchema.safeParse({
				...validUser,
				avatar: { shape: 'Hex Flat', eyes: 'Stars', color: 'mono' },
			}).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects a partial avatar.
	 * ES: Rechaza un avatar parcial.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a partial avatar', () => {
		expect(
			userSchema.safeParse({
				...validUser,
				avatar: { shape: 'Cube', eyes: 'Slant' },
			}).success,
		).toBe(false);
	});
});

/**
 * EN: Test suite for the shared settings identifiers.
 * ES: Suite de pruebas de los identificadores compartidos de ajustes.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('settings identifiers', () => {
	/**
	 * EN: Matches the frontend data files exactly.
	 * ES: Coincide exactamente con los ficheros de datos del frontend.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('match the frontend data files exactly', () => {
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

/**
 * EN: Test suite for the update-settings schema.
 * ES: Suite de pruebas del esquema de actualización de ajustes.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('updateSettingsSchema', () => {
	/**
	 * EN: Accepts a theme alone.
	 * ES: Acepta solo el tema.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts theme alone', () => {
		expect(updateSettingsSchema.parse({ theme: 'acid' })).toEqual({
			theme: 'acid',
		});
	});

	/**
	 * EN: Accepts a complete avatar alone.
	 * ES: Acepta solo un avatar completo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a complete avatar alone', () => {
		expect(
			updateSettingsSchema.parse({
				avatar: { shape: 'Cube', eyes: 'Slant', color: 'violet' },
			}),
		).toEqual({ avatar: { shape: 'Cube', eyes: 'Slant', color: 'violet' } });
	});

	/**
	 * EN: Accepts both settings at once.
	 * ES: Acepta ambos ajustes a la vez.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects an empty body.
	 * ES: Rechaza un cuerpo vacío.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an empty body', () => {
		const result = updateSettingsSchema.safeParse({});
		expect(result.success).toBe(false);
		if (!result.success) {
			expect(result.error.issues[0].message).toBe(
				'At least one setting must be provided',
			);
		}
	});

	/**
	 * EN: Rejects unknown values and unknown fields.
	 * ES: Rechaza valores desconocidos y campos desconocidos.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Test suite for the session schema.
 * ES: Suite de pruebas del esquema de sesión.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('sessionSchema', () => {
	const valid = {
		accessToken: 'access',
		refreshToken: 'refresh',
		tokenType: 'bearer',
		expiresIn: 3600,
		expiresAt: 1717236000,
	};

	/**
	 * EN: Accepts a complete session.
	 * ES: Acepta una sesión completa.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a complete session', () => {
		expect(sessionSchema.parse(valid)).toEqual(valid);
	});

	/**
	 * EN: Rejects an empty access token.
	 * ES: Rechaza un token de acceso vacío.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an empty access token', () => {
		expect(sessionSchema.safeParse({ ...valid, accessToken: '' }).success).toBe(
			false,
		);
	});

	/**
	 * EN: Rejects a negative expiresIn.
	 * ES: Rechaza un expiresIn negativo.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects negative expiresIn', () => {
		expect(sessionSchema.safeParse({ ...valid, expiresIn: -1 }).success).toBe(
			false,
		);
	});
});

/**
 * EN: Test suite for the login request schema.
 * ES: Suite de pruebas del esquema de petición de login.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('loginRequestSchema', () => {
	/**
	 * EN: Normalizes email casing and whitespace.
	 * ES: Normaliza mayúsculas y espacios del email.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('normalizes email casing and whitespace', () => {
		expect(
			loginRequestSchema.parse({
				email: '  Ada@Example.COM ',
				password: 'secreto',
			}),
		).toEqual({ email: 'ada@example.com', password: 'secreto' });
	});

	/**
	 * EN: Rejects a missing email.
	 * ES: Rechaza un email ausente.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a missing email', () => {
		const res = loginRequestSchema.safeParse({ password: 'secreto' });
		expect(res.success).toBe(false);
	});

	/**
	 * EN: Rejects a malformed email.
	 * ES: Rechaza un email malformado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a malformed email', () => {
		expect(
			loginRequestSchema.safeParse({ email: 'ada@', password: 'x' }).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects an empty password.
	 * ES: Rechaza una contraseña vacía.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an empty password', () => {
		expect(
			loginRequestSchema.safeParse({ email: 'ada@example.com', password: '' })
				.success,
		).toBe(false);
	});

	/**
	 * EN: Rejects unknown fields in the login body.
	 * ES: Rechaza campos desconocidos en el cuerpo del login.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects unknown fields', () => {
		expect(
			loginRequestSchema.safeParse({
				email: 'ada@example.com',
				password: 'x',
				role: 'admin',
			}).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects an absurdly long password.
	 * ES: Rechaza una contraseña absurdamente larga.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an absurdly long password', () => {
		expect(
			loginRequestSchema.safeParse({
				email: 'ada@example.com',
				password: 'a'.repeat(201),
			}).success,
		).toBe(false);
	});

	/**
	 * EN: Accepts a username instead of an email.
	 * ES: Acepta un nombre de usuario en vez de un email.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a username instead of an email', () => {
		expect(
			loginRequestSchema.parse({ username: 'Ada', password: 'x' }),
		).toEqual({ username: 'Ada', password: 'x' });
	});

	/**
	 * EN: Rejects an empty username.
	 * ES: Rechaza un nombre de usuario vacío.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an empty username', () => {
		expect(
			loginRequestSchema.safeParse({ username: '   ', password: 'x' }).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects a username longer than 50 characters.
	 * ES: Rechaza un nombre de usuario de más de 50 caracteres.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a username longer than 50 characters', () => {
		expect(
			loginRequestSchema.safeParse({ username: 'a'.repeat(51), password: 'x' })
				.success,
		).toBe(false);
	});

	/**
	 * EN: Rejects both identifier fields at once.
	 * ES: Rechaza ambos campos identificadores a la vez.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Test suite for the register request schema.
 * ES: Suite de pruebas del esquema de petición de registro.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('registerRequestSchema', () => {
	const valid = {
		email: 'ada@example.com',
		password: 'Secreto-Seguro1',
		name: 'Ada Lovelace',
	};

	/**
	 * EN: Accepts a complete request and trims the name.
	 * ES: Acepta una petición completa y recorta el nombre.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a complete request and trims the name', () => {
		expect(
			registerRequestSchema.parse({
				...valid,
				email: '  Ada@Example.COM ',
				name: '  Ada Lovelace  ',
			}),
		).toEqual(valid);
	});

	/**
	 * EN: Rejects a missing name.
	 * ES: Rechaza un nombre ausente.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a missing name', () => {
		const withoutName = { email: valid.email, password: valid.password };
		expect(registerRequestSchema.safeParse(withoutName).success).toBe(false);
	});

	/**
	 * EN: Rejects a blank name.
	 * ES: Rechaza un nombre en blanco.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a blank name', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, name: '   ' }).success,
		).toBe(false);
	});

	/**
	 * EN: Rejects a name over 50 characters.
	 * ES: Rechaza un nombre de más de 50 caracteres.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a name over 50 characters', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, name: 'a'.repeat(51) })
				.success,
		).toBe(false);
	});

	/**
	 * EN: Rejects unknown fields in the register body.
	 * ES: Rechaza campos desconocidos en el cuerpo del registro.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects unknown fields', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, role: 'admin' }).success,
		).toBe(false);
	});

	/**
	 * EN: Reuses the login email and password rules.
	 * ES: Reutiliza las reglas de email y contraseña del login.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('reuses the login email and password rules', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, email: 'ada@' }).success,
		).toBe(false);
		expect(
			registerRequestSchema.safeParse({ ...valid, password: '' }).success,
		).toBe(false);
	});

	/**
	 * EN: Accepts a password meeting the policy.
	 * ES: Acepta una contraseña que cumple la política.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a password meeting the policy', () => {
		expect(
			registerRequestSchema.safeParse({ ...valid, password: 'Secreto1' })
				.success,
		).toBe(true);
	});

	/**
	 * EN: Rejects passwords breaking each policy rule.
	 * ES: Rechaza contraseñas que rompen cada regla de la política.
	 * @param password EN: Candidate password. / ES: Contraseña candidata.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it.each([
		['abc1D', 'too short'],
		['SECRETO1', 'no lowercase'],
		['secreto1', 'no uppercase'],
		['SecretoSeguro', 'no number'],
	])('rejects a password with %s', (password) => {
		const result = registerRequestSchema.safeParse({ ...valid, password });
		expect(result.success).toBe(false);
	});

	/**
	 * EN: Reports every unmet password rule.
	 * ES: Reporta cada regla de contraseña incumplida.
	 * @returns EN: Nothing; exits early when parsing succeeds. / ES: Nada; sale antes cuando el parseo tiene éxito.
	 */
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

/**
 * EN: Test suite for the logout request schema.
 * ES: Suite de pruebas del esquema de petición de logout.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('logoutRequestSchema', () => {
	/**
	 * EN: Defaults a missing scope to local.
	 * ES: Fija el scope a local si falta.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('defaults a missing scope to local', () => {
		expect(logoutRequestSchema.parse({})).toEqual({ scope: 'local' });
	});

	/**
	 * EN: Accepts an explicit global scope.
	 * ES: Acepta un scope global explícito.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts an explicit global scope', () => {
		expect(logoutRequestSchema.parse({ scope: 'global' })).toEqual({
			scope: 'global',
		});
	});

	/**
	 * EN: Rejects an unknown scope.
	 * ES: Rechaza un scope desconocido.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects an unknown scope', () => {
		expect(logoutRequestSchema.safeParse({ scope: 'others' }).success).toBe(
			false,
		);
	});

	/**
	 * EN: Rejects unknown fields in the logout body.
	 * ES: Rechaza campos desconocidos en el cuerpo del logout.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects unknown fields', () => {
		expect(
			logoutRequestSchema.safeParse({ scope: 'local', all: true }).success,
		).toBe(false);
	});
});

/**
 * EN: Test suite for the add-friend schema.
 * ES: Suite de pruebas del esquema para añadir amigos.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('addFriendSchema', () => {
	/**
	 * EN: Accepts a UUID friendId.
	 * ES: Acepta un friendId UUID.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a UUID friendId', () => {
		expect(
			addFriendSchema.parse({
				friendId: '22222222-2222-4222-8222-222222222222',
			}),
		).toEqual({ friendId: '22222222-2222-4222-8222-222222222222' });
	});

	/**
	 * EN: Rejects missing, malformed or extra fields.
	 * ES: Rechaza campos ausentes, malformados o extra.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

/**
 * EN: Test suite for the friendId param schema.
 * ES: Suite de pruebas del esquema del parámetro friendId.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('friendIdParamSchema', () => {
	/**
	 * EN: Accepts a UUID userId.
	 * ES: Acepta un userId UUID.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts a UUID userId', () => {
		expect(
			friendIdParamSchema.parse({
				userId: '22222222-2222-4222-8222-222222222222',
			}),
		).toEqual({ userId: '22222222-2222-4222-8222-222222222222' });
	});

	/**
	 * EN: Rejects a malformed userId.
	 * ES: Rechaza un userId malformado.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects a malformed userId', () => {
		expect(friendIdParamSchema.safeParse({ userId: 'no-uuid' }).success).toBe(
			false,
		);
	});
});

/**
 * EN: Test suite for the chat body schema.
 * ES: Suite de pruebas del esquema del cuerpo del chat.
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
 * EN: Test suite for the user search query schema.
 * ES: Suite de pruebas del esquema de búsqueda de usuarios.
 * @returns EN: Nothing. / ES: Nada.
 */
describe('userSearchQuerySchema', () => {
	/**
	 * EN: Accepts text with the default limit.
	 * ES: Acepta texto con el límite por defecto.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('accepts text with default limit', () => {
		expect(userSearchQuerySchema.parse({ search: 'grace' })).toEqual({
			search: 'grace',
			limit: 20,
		});
	});

	/**
	 * EN: Trims the search text.
	 * ES: Recorta el texto de búsqueda.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('trims the search text', () => {
		expect(userSearchQuerySchema.parse({ search: '  grace  ' }).search).toBe(
			'grace',
		);
	});

	/**
	 * EN: Rejects text shorter than 2 characters.
	 * ES: Rechaza texto de menos de 2 caracteres.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	it('rejects text shorter than 2 characters', () => {
		expect(userSearchQuerySchema.safeParse({ search: 'g' }).success).toBe(
			false,
		);
		expect(userSearchQuerySchema.safeParse({ search: '  ' }).success).toBe(
			false,
		);
	});

	/**
	 * EN: Caps text at 40 characters.
	 * ES: Limita el texto a 40 caracteres.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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

	/**
	 * EN: Rejects limits outside 1-50.
	 * ES: Rechaza límites fuera de 1-50.
	 * @returns EN: Nothing. / ES: Nada.
	 */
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
