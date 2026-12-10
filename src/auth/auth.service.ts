import type {
	Session as SupabaseSession,
	User as SupabaseUser,
} from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import { validateEnv } from '../config/env.validation';
import { z } from 'zod';
import {
	sessionSchema,
	userSchema,
	type DeleteAccountResponse,
	type GoogleLoginRequest,
	type GoogleLoginResponse,
	type GoogleOAuthUrlResponse,
	type PasswordRecoverRequest,
	type PasswordRecoverResponse,
	type PasswordResetRequest,
	type PasswordResetResponse,
	type LoginErrorCode,
	type LoginRequest,
	type LoginResponse,
	type LogoutResponse,
	type LogoutScope,
	type PublicUser,
	type RegisterRequest,
	type RegisterResponse,
	type Session,
	type UpdateProfileRequest,
	type UpdateProfileResponse,
	type UpdateSettingsRequest,
	type User,
	type UserSettings,
} from '../models';
import {
	emptyProfileView,
	ensureProfileRow,
	findProfile,
	findProfileNameOwner,
	saveProfileName,
	saveSettings,
	type ProfileView,
} from '../profiles/profiles.repository';
import { withAdminDb, withUserDb } from '../database/client';
import {
	getSupabaseAdminClient,
	getSupabaseClient,
} from '../supabase/supabase.client';
import { deleteAllUserData } from './account.repository';

/**
 * `POST /api/auth/login` — autentica email o nombre de usuario +
 * contraseña contra Supabase Auth y devuelve la sesión (access +
 * refresh token) junto al usuario.
 *
 * Regla de seguridad: nunca se filtra si el identificador existe. Todo
 * fallo de credenciales responde el mismo 401 genérico; el código real
 * de Supabase solo va al log del servidor.
 */
export async function login(credentials: LoginRequest): Promise<LoginResponse> {
	const supabase = getSupabaseClient();
	const email =
		credentials.email ??
		(await resolveEmailForUsername(credentials.username ?? ''));
	const { data, error } = await supabase.auth.signInWithPassword({
		email,
		password: credentials.password,
	});

	if (error) throw mapLoginError(error);
	if (!data.user || !data.session) {
		throw ApiError.internal('Supabase returned an incomplete login response');
	}

	// Los ajustes viajan dentro del User: al loguearse la configuración
	// queda lista sin peticiones extra.
	const view = await withUserDb(data.user.id, (db) =>
		findProfile(db, data.user.id),
	);
	return {
		user: toPublicUser(data.user, view),
		session: toSession(data.session),
	};
}

/**
 * `POST /api/auth/register` — crea la cuenta en Supabase Auth con email,
 * contraseña y nombre visible (este último en `user_metadata`).
 *
 * A diferencia del login, aquí sí se dice si el email ya existe (409):
 * ocultarlo impediría al usuario saber que debe iniciar sesión en vez
 * de registrarse. El nombre visible también es único (409 si lo tiene
 * otro piloto, insensible a mayúsculas). Si el proyecto exige confirmar
 * el email, Supabase no devuelve sesión y se indica con
 * `emailConfirmationRequired`.
 */
export async function register(
	input: RegisterRequest,
): Promise<RegisterResponse> {
	const admin = getSupabaseAdminClient();
	await ensureNameAvailable(admin, null, input.name);
	const supabase = getSupabaseClient();
	const { data, error } = await supabase.auth.signUp({
		email: input.email,
		password: input.password,
		options: { data: { name: input.name } },
	});

	if (error) throw mapRegisterError(error);
	if (!data.user) {
		throw ApiError.internal(
			'Supabase returned an incomplete register response',
		);
	}

	// El alta deja la fila de perfil creada (con el nombre del registro):
	// así el nivel y el perfil público existen desde el primer día. Si no
	// se puede (p. ej. sin sesión ni service_role), no se bloquea el
	// registro: la fila se crea de forma perezosa al primer PATCH.
	await ensureProfileRowBestEffort(data.user.id, input.name, data.session);

	return {
		user: toPublicUser(data.user, await readProfileView(data.user.id)),
		session: data.session ? toSession(data.session) : null,
		emailConfirmationRequired: !data.session,
	};
}

/**
 * `POST /api/auth/google` — entra con Google mediante el `idToken`
 * que el frontend obtiene de Google Identity Services. Se canjea en
 * Supabase con `signInWithIdToken({ provider: 'google' })`, que crea
 * la cuenta si es la primera vez y devuelve la sesión igual que el
 * login con contraseña.
 *
 * Requiere el proveedor Google activado en el proyecto de Supabase
 * (Dashboard → Authentication → Providers → Google). Sin él, Supabase
 * rechaza el canje y aquí sale 503/400 según el caso.
 *
 * El nombre sigue la misma regla de unicidad que el registro, pero sin
 * 409: si el nombre de Google lo tiene otro piloto, se deriva uno
 * libre (`<nombre> <4 del id>`) para no dejar la cuenta recién creada
 * sin perfil. El usuario puede cambiarlo después en
 * `PATCH /api/auth/profile`.
 */
export async function loginWithGoogle(
	input: GoogleLoginRequest,
): Promise<GoogleLoginResponse> {
	const supabase = getSupabaseClient();
	let result = await supabase.auth.signInWithIdToken({
		provider: 'google',
		token: input.idToken,
	});

	// Ese correo ya tiene cuenta: en vez de responder un 401 engañoso,
	// preparamos la unificación y se reintenta. Si Supabase enlaza la
	// identidad (lo hace solo cuando el correo existente está
	// confirmado), la sesión que sale de aquí es la del usuario
	// **antiguo**: puede entrar con Google y con su contraseña.
	if (result.error && isEmailAlreadyRegistered(result.error)) {
		if (await prepareGoogleAccountMerge(input.idToken)) {
			result = await supabase.auth.signInWithIdToken({
				provider: 'google',
				token: input.idToken,
			});
			if (result.error && isEmailAlreadyRegistered(result.error)) {
				// Supabase sigue sin unificar: no se puede enlazar desde
				// el servidor (no hay endpoint admin para eso). Se dice
				// claro en vez de fingir un fallo de credenciales.
				throw ApiError.conflict(
					'This email already has an account that could not be linked. Sign in with your password.',
				);
			}
		}
	}

	if (result.error) throw mapOAuthError(result.error);
	if (!result.data.user || !result.data.session) {
		throw ApiError.internal('Supabase returned an incomplete OAuth response');
	}

	const preferredName =
		input.name ??
		googleDisplayName(result.data.user) ??
		emailPrefix(result.data.user);
	await ensureGoogleProfileRowBestEffort(
		result.data.user.id,
		preferredName,
		result.data.session,
	);

	const view = await readProfileView(result.data.user.id);
	return {
		user: toPublicUser(result.data.user, view),
		session: toSession(result.data.session),
	};
}

/** Códigos de Supabase que significan "ese correo ya tiene cuenta". */
const ALREADY_REGISTERED_CODES = new Set([
	'user_already_exists',
	'email_exists',
]);

/**
 * true si el fallo de Supabase es "el correo ya está registrado". Se
 * mira el código y, por si la versión desplegada no lo envía, también
 * el texto del mensaje.
 */
function isEmailAlreadyRegistered(error: {
	code?: string;
	message?: string;
}): boolean {
	if (error.code && ALREADY_REGISTERED_CODES.has(error.code)) return true;
	return /already (?:been )?registered|already belongs to an existing account/i.test(
		error.message ?? '',
	);
}

/**
 * Prepara la unificación de una cuenta existente con la de Google.
 * Devuelve `true` si se puede reintentar el canje; `false` si no (y
 * entonces el error original se responde tal cual).
 *
 * El orden importa y cada paso es una comprobación de seguridad:
 *
 * 1. **Verificar el `idToken` contra Google** (`tokeninfo`). Sin esto
 *    habría que creerse el correo que decida quien mande el token, y
 *    enlazar a ciegas es una vía directa de robo de cuenta.
 * 2. Solo se actúa si Google marca el correo como **verificado**.
 * 3. Se busca el usuario existente con ese correo; si su correo aún no
 *    está confirmado en Supabase, se confirma: quien acaba de
 *    demostrarlo ante Google es el dueño, y sin confirmarlo Supabase
 *    **no** enlaza identidades (ese es el motivo habitual del fallo).
 *
 * No se enlaza nada a mano: el enlace lo hace Supabase al reintentar,
 * con su propia verificación. Este solo retira el obstáculo.
 */
async function prepareGoogleAccountMerge(idToken: string): Promise<boolean> {
	const claims = await verifyGoogleIdToken(idToken);
	if (!claims || !claims.emailVerified) {
		logger.warn(
			'Google account merge skipped: the id token could not be verified with Google',
		);
		return false;
	}

	const existing = await findAuthUserByEmail(claims.email);
	if (!existing) return false;
	if (existing.email_confirmed_at) return true;

	const admin = getSupabaseAdminClient();
	const { error } = await admin.auth.admin.updateUserById(existing.id, {
		email_confirm: true,
	});
	if (error) {
		logger.warn(
			`Google account merge skipped: email confirmation failed for ${existing.id} (${error.message})`,
		);
		return false;
	}
	logger.log(`Google account merge prepared for existing user ${existing.id}`);
	return true;
}

/** Correo y su verificación, leídos de un `idToken` ya validado por Google. */
interface GoogleIdClaims {
	email: string;
	emailVerified: boolean;
}

/** Cuánto se espera a Google antes de rendirse (ms). */
const GOOGLE_TOKENINFO_TIMEOUT_MS = 5000;

/**
 * Valida el `idToken` contra el endpoint `tokeninfo` de Google y
 * devuelve sus claims de correo. `null` si Google lo rechaza (caducado,
 * firma inválida, caída): en ese caso no se toca nada.
 *
 * No se comprueba `aud` aquí: el Client ID vive en Supabase, no en el
 * backend. Tampoco hace falta para la seguridad de esta función: un
 * token válido solo puede llevar el correo de la cuenta de Google que
 * lo emitió, que es exactamente la cuenta que se está intentando
 * enlazar.
 */
async function verifyGoogleIdToken(
	idToken: string,
): Promise<GoogleIdClaims | null> {
	try {
		const response = await fetch(
			`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
			{ signal: AbortSignal.timeout(GOOGLE_TOKENINFO_TIMEOUT_MS) },
		);
		if (!response.ok) return null;
		const payload = (await response.json()) as Record<string, unknown>;
		const email = typeof payload.email === 'string' ? payload.email.trim() : '';
		if (!email) return null;
		return {
			email,
			emailVerified: String(payload.email_verified) === 'true',
		};
	} catch (error) {
		logger.warn(`Google tokeninfo rejected the id token: ${String(error)}`);
		return null;
	}
}

/**
 * `GET /api/auth/google/url` — URL de consentimiento de Google para el
 * flujo redirect clásico (el frontend redirige allí y Supabase devuelve
 * al `redirectTo` con la sesión en el fragmento). Alternativa al
 * `idToken` cuando el cliente no usa Google Identity Services.
 */
export async function getGoogleOAuthUrl(
	redirectTo?: string,
): Promise<GoogleOAuthUrlResponse> {
	const supabase = getSupabaseClient();
	const { data, error } = await supabase.auth.signInWithOAuth({
		provider: 'google',
		options: {
			...(redirectTo ? { redirectTo } : {}),
			skipBrowserRedirect: true,
		},
	});

	if (error) throw mapOAuthError(error);
	if (!data.url) throw ApiError.internal('OAuth provider returned no URL');
	return { url: data.url };
}

/** Nombre que trae Google en la metadata (`full_name` o `name`). */
function googleDisplayName(user: SupabaseUser): string | null {
	const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
	for (const key of ['full_name', 'name']) {
		const parsed = z.string().trim().min(1).max(50).safeParse(metadata[key]);
		if (parsed.success) return parsed.data;
	}
	return null;
}

/** Prefijo del email como último recurso para el nombre visible. */
function emailPrefix(user: SupabaseUser): string | null {
	const prefix = (user.email ?? '').split('@')[0]?.trim().slice(0, 50);
	return prefix ? prefix : null;
}

/**
 * Crea la fila de `profiles` tras la primera entrada con Google. Si el
 * nombre preferido lo tiene otro piloto, deriva uno libre antes de
 * insertar para no romper la unicidad; si aun así no se puede (p. ej.
 * sin sesión ni service_role), no bloquea el login: la fila se crea de
 * forma perezosa al primer PATCH, igual que en el registro.
 */
async function ensureGoogleProfileRowBestEffort(
	userId: string,
	preferredName: string | null,
	session: SupabaseSession | null,
): Promise<void> {
	try {
		const name = await resolveGoogleName(userId, preferredName);
		if (session) {
			await withUserDb(userId, (db) => ensureProfileRow(db, userId, name));
			return;
		}
		if (validateEnv().SUPABASE_SERVICE_ROLE_KEY) {
			await withAdminDb((db) => ensureProfileRow(db, userId, name));
		}
	} catch (error) {
		logger.warn(`Google profile row skipped for ${userId}: ${String(error)}`);
	}
}

/**
 * Nombre libre para la cuenta de Google: el preferido si nadie lo
 * tiene, o `<preferido> <4 del id>` si está cogido. Sin preferido
 * (sin nombre de Google ni email), null: la cuenta entra igual y el
 * nombre se fija después en el perfil.
 */
async function resolveGoogleName(
	userId: string,
	preferred: string | null,
): Promise<string | null> {
	if (!preferred) return null;
	if (await isNameTaken(userId, preferred)) {
		const fallback = `${preferred.slice(0, 45)} ${userId.slice(0, 4)}`;
		if (await isNameTaken(userId, fallback)) return null;
		return fallback;
	}
	return preferred;
}

/** true si otro piloto tiene el nombre (Auth o tabla `profiles`). */
async function isNameTaken(userId: string, name: string): Promise<boolean> {
	try {
		const admin = getSupabaseAdminClient();
		const wanted = name.toLowerCase();
		const perPage = 100;
		let page = 1;
		for (;;) {
			const { data, error } = await admin.auth.admin.listUsers({
				page,
				perPage,
			});
			if (error) return true;
			const users = data.users ?? [];
			if (
				users.some(
					(user) =>
						user.id !== userId && metadataName(user).toLowerCase() === wanted,
				)
			)
				return true;
			if (users.length < perPage) break;
			page += 1;
		}
		const owner = await withAdminDb((db) => findProfileNameOwner(db, wanted));
		return owner !== null && owner !== userId;
	} catch {
		return true;
	}
}

/** Tope de páginas de `listUsers` en la búsqueda de correo (seguridad). */
const MAX_USER_LIST_PAGES = 100;

/**
 * Usuario de Auth con ese correo (insensible a mayúsculas) o `null`.
 *
 * Supabase no ofrece búsqueda por correo en la Admin API, así que se
 * pagina `listUsers` igual que `isNameTaken`. Solo se usa en el camino
 * de unificación de cuentas, donde el correo viene verificado por
 * Google.
 */
async function findAuthUserByEmail(
	email: string,
): Promise<SupabaseUser | null> {
	const admin = getSupabaseAdminClient();
	const wanted = email.trim().toLowerCase();
	const perPage = 100;
	for (let page = 1; page <= MAX_USER_LIST_PAGES; page += 1) {
		const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
		if (error) {
			logger.warn(
				`Email lookup failed while merging Google account: ${error.message}`,
			);
			return null;
		}
		const users = data.users ?? [];
		const match = users.find(
			(user) => (user.email ?? '').toLowerCase() === wanted,
		);
		if (match) return match;
		if (users.length < perPage) return null;
	}
	return null;
}

/**
 * Ruta del frontend que recibe el enlace de recuperación. Debe estar
 * además en las **Redirect URLs** de Supabase: si no, Supabase
 * rechaza el `redirectTo` y el correo no sale (nuestro 200 lo tapa).
 */
const RECOVERY_RESET_PATH = '/reset-password';

/** URL http(s) parseada, o `null` si no lo es (p. ej. `javascript:`). */
function parseHttpUrl(value: string): URL | null {
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
	} catch {
		return null;
	}
}

/**
 * true si el origen es loopback (`localhost`, `127.0.0.1`, `[::1]`).
 * También true si ni siquiera es una URL: lo que no se pueda leer
 * como origen no se manda.
 *
 * Existe porque en producción `FRONTEND_URL` puede faltar y el
 * fallback (`CORS_ORIGIN[0]`) puede ser a su vez una dirección local
 * copiada del `.env` de desarrollo: mandarla sería repetir el bug de
 * "el enlace del correo apunta a localhost".
 */
function isLoopbackOrigin(origin: string): boolean {
	try {
		const { hostname } = new URL(origin);
		return (
			hostname === 'localhost' ||
			hostname === '127.0.0.1' ||
			hostname === '::1' ||
			hostname === '[::1]'
		);
	} catch {
		return true;
	}
}

/** Origen de CORS_ORIGIN[0] (sin barra final); '' si no está. */
function corsWebOrigin(): string {
	return (validateEnv().CORS_ORIGIN[0] ?? '').replace(/\/+$/, '');
}

/**
 * `redirectTo` del email de recuperación.
 *
 * Tres pasos, en orden:
 *
 * 1. **`FRONTEND_URL` manda siempre**, sea cual sea el modo: es la
 *    señal explícita de "esta es la web". Así el enlace sale bien
 *    aunque el entorno no tenga `NODE_ENV=production`.
 * 2. Sin ella, **en producción** se usa `CORS_ORIGIN[0]`, pero solo
 *    si no es local (`localhost`, `127.0.0.1`, `[::1]`): una lista de
 *    desarrollo copiada a Render jamás sale en un correo. Sin origen
 *    válido no se manda `redirectTo` —manda la Site URL de Supabase—
 *    y queda un error en el log.
 * 3. **En desarrollo** manda lo que pida el cliente (o nada: entonces
 *    vale la Site URL, que en dev sí apunta a localhost).
 *
 * En los pasos 1 y 2 el *path* lo conserva el cliente: quien pida
 * `http://localhost:3001/reset-password` acaba en
 * `https://tu-frontend.example.com/reset-password`. Un `redirectTo`
 * que no sea `http(s)` se ignora y se usa el callback por defecto.
 *
 * `NODE_ENV` lo fija Render en producción; en local (`start:dev`,
 * `test`) no es `production`.
 */
function recoveryRedirectTo(clientRedirect?: string): string | undefined {
	const configured = validateEnv().FRONTEND_URL;
	if (configured && !isLoopbackOrigin(configured)) {
		return withOrigin(configured, clientRedirect);
	}

	if (process.env.NODE_ENV === 'production') {
		const origin = corsWebOrigin();
		if (!origin || isLoopbackOrigin(origin)) {
			logger.error(
				`Recovery email sent without a production origin (FRONTEND_URL/CORS_ORIGIN = ${origin || 'empty'}): falling back to the Supabase Site URL. Set FRONTEND_URL to the frontend domain so the link never points at localhost.`,
			);
			return undefined;
		}
		return withOrigin(origin, clientRedirect);
	}

	return clientRedirect;
}

/** Pega el path del cliente (o la ruta de reseteo por defecto) a un origen. */
function withOrigin(origin: string, clientRedirect?: string): string {
	if (!clientRedirect) return `${origin}${RECOVERY_RESET_PATH}`;
	const target = parseHttpUrl(clientRedirect);
	if (!target) return `${origin}${RECOVERY_RESET_PATH}`;
	return `${origin}${target.pathname}${target.search}`;
}

/**
 * `POST /api/auth/password/recover` — pide el email de recuperación.
 * Supabase envía el enlace con el token al correo si la cuenta existe.
 *
 * El destino del enlace lo decide `recoveryRedirectTo`: en producción,
 * siempre la web; en desarrollo, localhost.
 *
 * Regla de seguridad: **siempre responde 200 aunque el email no
 * exista**. Revelar qué correos están registrados permitiría enumerar
 * cuentas. Solo el rate limit (429) y la caída del proveedor (503) se
 * revelan, porque hablan del estado del servicio y no del email.
 */
export async function requestPasswordRecovery(
	input: PasswordRecoverRequest,
): Promise<PasswordRecoverResponse> {
	const supabase = getSupabaseClient();
	const redirectTo = recoveryRedirectTo(input.redirectTo);
	const { error } = await supabase.auth.resetPasswordForEmail(input.email, {
		...(redirectTo ? { redirectTo } : {}),
	});

	if (error) {
		const { code, status } = error;
		logger.warn(
			`Recovery email rejected by Supabase (code=${code ?? 'unknown'}, status=${status ?? '-'})`,
		);
		if (code === 'too_many_requests' || status === 429) {
			throw ApiError.tooManyRequests('Too many attempts. Try again later');
		}
		if (
			code === 'provider_disabled' ||
			code === 'email_provider_disabled' ||
			(status && status >= 500)
		) {
			throw ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		}
		// Cualquier otro error (p. ej. email desconocido) se traga a
		// propósito: responder 200 es lo que impide enumerar cuentas.
	}

	return { sent: true };
}

/**
 * `POST /api/auth/password/reset` — fija la contraseña nueva con el
 * token del enlace de recuperación (el `access_token` del fragmento
 * `#access_token=…&type=recovery`).
 *
 * El token se valida contra el servidor de Auth (no solo el JWT) y la
 * contraseña se cambia con la Admin API sobre el propio usuario del
 * token, igual que `PATCH /api/auth/profile`. Además se revocan todas
 * las demás sesiones del usuario: quien tuviera una (p. ej. un atacante
 * con una sesión robada) pierde el acceso al resetear.
 */
export async function resetPassword(
	input: PasswordResetRequest,
): Promise<PasswordResetResponse> {
	const user = await fetchAuthUser(input.token);
	const admin = getSupabaseAdminClient();
	const { error } = await admin.auth.admin.updateUserById(user.id, {
		password: input.newPassword,
	});
	if (error) throw mapPasswordResetError(error);

	await revokeSessionsBestEffort(input.token);
	return { reset: true };
}

/**
 * Revoca todas las sesiones del usuario tras el reseteo. Es
 * best-effort: la contraseña ya cambió, así que un fallo aquí solo se
 * registra (el token de recuperación caduca igualmente y el login con
 * la contraseña vieja ya no funciona).
 */
async function revokeSessionsBestEffort(accessToken: string): Promise<void> {
	try {
		const { SUPABASE_URL, SUPABASE_ANON_KEY } = validateEnv();
		const res = await fetch(`${SUPABASE_URL}/auth/v1/logout?scope=global`, {
			method: 'POST',
			headers: {
				apikey: SUPABASE_ANON_KEY,
				Authorization: `Bearer ${accessToken}`,
			},
		});
		if (!res.ok) {
			logger.warn(`Post-reset session revoke returned ${res.status}`);
		}
	} catch (error) {
		logger.warn(`Post-reset session revoke skipped: ${String(error)}`);
	}
}

/**
 * Traduce los errores del cambio de contraseña a nuestro formato. Los
 * 4xx del proveedor son mensajes de validación pensados para el
 * usuario y se pasan tal cual, como en el registro; el resto colapsa
 * a un 500 genérico sin filtrar nada.
 */
export function mapPasswordResetError(error: {
	code?: string;
	status?: number;
	message?: string;
}): ApiError {
	const { code, status, message } = error;
	logger.warn(
		`Password reset rejected by Supabase (code=${code ?? 'unknown'}, status=${status ?? '-'})`,
	);

	if (code === 'too_many_requests' || status === 429) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (status && status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	if (message && status && status >= 400 && status < 500) {
		return ApiError.badRequest(message);
	}
	return ApiError.internal('Password reset failed');
}

/**
 * Traduce los errores del canje OAuth a nuestro formato. Un proveedor
 * mal configurado en Supabase es un 503 (no es culpa del cliente);
 * un token caducado o falso, un 401 genérico sin filtrar detalles.
 */
export function mapOAuthError(error: {
	code?: string;
	status?: number;
	message?: string;
}): ApiError {
	const { code, status, message } = error;
	logger.warn(
		`OAuth rejected by Supabase (code=${code ?? 'unknown'}, status=${status ?? '-'})`,
	);

	if (
		code === 'provider_disabled' ||
		code === 'email_provider_disabled' ||
		code === 'validation_failed' ||
		(message && /provider (is |not )?(enabled|disabled)/i.test(message))
	) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	if (code === 'too_many_requests' || status === 429) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (status && status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	if (message && /expired/i.test(message)) {
		return ApiError.unauthorized('Google sign-in expired. Try again');
	}
	return ApiError.unauthorized('Google sign-in failed');
}

/**
 * Crea la fila de `profiles` tras el registro sin romper el alta si no
 * hay cómo (cuenta pendiente de confirmar sin service_role). Con sesión
 * se inserta como el propio usuario (RLS `profiles_insert_own`); sin
 * ella, con `service_role` si la key está configurada.
 */
async function ensureProfileRowBestEffort(
	userId: string,
	name: string,
	session: SupabaseSession | null,
): Promise<void> {
	try {
		if (session) {
			await withUserDb(userId, (db) => ensureProfileRow(db, userId, name));
			return;
		}
		if (validateEnv().SUPABASE_SERVICE_ROLE_KEY) {
			await withAdminDb((db) => ensureProfileRow(db, userId, name));
		}
	} catch (error) {
		logger.warn(`Profile row creation skipped for ${userId}: ${String(error)}`);
	}
}

/** Perfil de lectura: el del usuario si hay sesión, o valores por defecto. */
async function readProfileView(userId: string): Promise<ProfileView> {
	try {
		return await withUserDb(userId, (db) => findProfile(db, userId));
	} catch {
		return emptyProfileView();
	}
}

/**
 * `POST /api/auth/logout` — revoca la sesión en el servidor de Auth
 * llamando a su endpoint `/logout` con el propio token del usuario
 * (no hace falta service_role: el Bearer ya autoriza).
 *
 * Con `scope: "local"` (defecto) solo cae la sesión actual; con
 * `"global"` se revocan además todas las demás sesiones del usuario.
 * El cliente además debe descartar los tokens que guardaba: un JWT
 * sigue siendo válido por firma hasta que caduca, pero Supabase ya no
 * lo acepta y `/me` responde 401.
 */
export async function logout(
	accessToken: string,
	scope: LogoutScope = 'local',
): Promise<LogoutResponse> {
	const { SUPABASE_URL, SUPABASE_ANON_KEY } = validateEnv();
	const url =
		scope === 'global'
			? `${SUPABASE_URL}/auth/v1/logout?scope=global`
			: `${SUPABASE_URL}/auth/v1/logout`;

	let res: Response;
	try {
		res = await fetch(url, {
			method: 'POST',
			headers: {
				apikey: SUPABASE_ANON_KEY,
				Authorization: `Bearer ${accessToken}`,
			},
		});
	} catch {
		throw ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}

	if (!res.ok) {
		if (res.status === 401 || res.status === 403) {
			throw ApiError.unauthorized('Session already closed or token invalid');
		}
		if (res.status === 429) {
			throw ApiError.tooManyRequests('Too many attempts. Try again later');
		}
		if (res.status >= 500) {
			throw ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		}
		throw ApiError.badRequest('Logout failed');
	}

	return { loggedOut: true, scope };
}

/**
 * `DELETE /api/auth/account` — borra la cuenta en Supabase Auth con la
 * Admin API (requiere service_role, solo servidor). Vale para cualquier
 * proveedor: una cuenta creada con Google tiene la misma ruta y el
 * mismo tratamiento que una con contraseña.
 *
 * Es idempotente: si el usuario ya no existe se responde éxito igual,
 * porque el estado final deseado (cuenta fuera) ya se cumple. El
 * cliente además debe descartar sus tokens, igual que en el logout.
 *
 * Si el primer intento falla (GoTrue puede responder
 * `Database error deleting user` cuando quedan referencias), se
 * liberan aquí las filas del piloto —las mismas que borrará la
 * cascada— y se reintenta **una** vez. Solo entonces se traduce el
 * error.
 */
export async function deleteAccount(
	userId: string,
): Promise<DeleteAccountResponse> {
	const supabase = getSupabaseAdminClient();

	const first = await supabase.auth.admin.deleteUser(userId);
	if (!first.error || isUserNotFound(first.error)) {
		return { deleted: true, userId };
	}

	logger.warn(
		`Account deletion retry for ${userId}: ${describeError(first.error)}`,
	);
	await clearUserDataBestEffort(userId);

	const second = await supabase.auth.admin.deleteUser(userId);
	if (!second.error || isUserNotFound(second.error)) {
		return { deleted: true, userId };
	}
	throw mapDeleteError(second.error);
}

/**
 * Borra las filas del piloto en nuestras tablas antes de reintentar el
 * borrado. Mejor esfuerzo: si esto falla (p. ej. sin service_role) el
 * reintento dirá la verdad y el error final sigue siendo el de
 * Supabase, no el de la limpieza.
 */
async function clearUserDataBestEffort(userId: string): Promise<void> {
	try {
		await withAdminDb((db) => deleteAllUserData(db, userId));
	} catch (error) {
		logger.warn(`User data cleanup skipped for ${userId}: ${String(error)}`);
	}
}

/** `code`/`status`/mensaje de un error de Supabase, para el log. */
function describeError(error: {
	code?: string;
	status?: number;
	message?: string;
}): string {
	return `code=${error.code ?? 'unknown'}, status=${error.status ?? '-'}${
		error.message ? `, message=${error.message}` : ''
	}`;
}

/** Detecta el "usuario inexistente": por código o por status 404. */
function isUserNotFound(error: { code?: string; status?: number }): boolean {
	return error.code === 'user_not_found' || error.status === 404;
}

/**
 * Traduce los errores de borrado a nuestro formato. Un 401/403 aquí es
 * un fallo de configuración (service_role inválida), no del cliente:
 * se responde 500 genérico sin filtrar nada.
 */
export function mapDeleteError(error: {
	code?: string;
	status?: number;
	message?: string;
}): ApiError {
	const { status } = error;
	logger.warn(`Delete rejected by Supabase (${describeError(error)})`);

	if (status === 429) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (status && status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	return ApiError.internal('Account deletion failed');
}

/**
 * `GET /api/auth/settings` — devuelve los ajustes guardados del
 * portador del token. Reutiliza el usuario ya validado: cero llamadas
 * extra al proveedor.
 */
export function getSettings(user: User): UserSettings {
	return { theme: user.theme, avatar: user.avatar };
}

/**
 * `PATCH /api/auth/settings` — guarda theme y/o avatar en la tabla
 * `profiles` del portador del token. Resuelve primero el user_id y
 * delega en el repositorio, que fusiona con lo guardado para no borrar
 * lo no enviado.
 */
export async function updateSettings(
	accessToken: string,
	input: UpdateSettingsRequest,
): Promise<UserSettings> {
	const user = await fetchAuthUser(accessToken);
	return withUserDb(user.id, (db) => saveSettings(db, user.id, input));
}

/**
 * `PATCH /api/auth/profile` — cambia el nombre visible y/o el correo
 * del portador del token.
 *
 * El nombre se escribe en `user_metadata` (fuente de identidad, vía
 * Admin API) y en la copia de lectura de `profiles`, en ese orden, tras
 * comprobar que ningún otro piloto lo tiene (409 si está cogido). El
 * correo se cambia con la Admin API y se normaliza a minúsculas; si el
 * proyecto exige confirmar el cambio, el proveedor no lo aplica hasta
 * la confirmación y se responde `emailConfirmationRequired: true` (el
 * `user` trae entonces el correo anterior). Cambiar el correo no
 * invalida la sesión: el `sub` del token no cambia.
 */
export async function updateProfile(
	accessToken: string,
	input: UpdateProfileRequest,
): Promise<UpdateProfileResponse> {
	const me = await fetchAuthUser(accessToken);
	const admin = getSupabaseAdminClient();
	let emailConfirmationRequired = false;

	if (
		input.email !== undefined &&
		input.email !== (me.email ?? '').toLowerCase()
	) {
		await ensureEmailAvailable(admin, me.id, input.email);
		const { data, error } = await admin.auth.admin.updateUserById(me.id, {
			email: input.email,
		});
		if (error) throw mapProfileEmailError(error);
		if (!data.user) throw ApiError.internal('Profile update failed');
		// Con confirmación de cambio exigida, el proveedor conserva el
		// correo anterior hasta que se confirma el nuevo.
		emailConfirmationRequired =
			(data.user.email ?? '').toLowerCase() !== input.email;
	}

	if (input.name !== undefined) {
		await ensureNameAvailable(admin, me.id, input.name);
		const { data, error } = await admin.auth.admin.updateUserById(me.id, {
			user_metadata: { ...(me.user_metadata ?? {}), name: input.name },
		});
		if (error) throw mapProfileEmailError(error);
		if (!data.user) throw ApiError.internal('Profile update failed');
		await withUserDb(me.id, (db) =>
			saveProfileName(db, me.id, input.name as string),
		);
	}

	const { data, error } = await admin.auth.admin.getUserById(me.id);
	if (error || !data.user) throw ApiError.internal('Profile update failed');
	const view = await withUserDb(me.id, (db) => findProfile(db, me.id));
	return { user: toPublicUser(data.user, view), emailConfirmationRequired };
}

/**
 * Comprueba que el correo no pertenece a otra cuenta, paginando la
 * lista del proveedor. Falla cerrado: si el proveedor no contesta, 503
 * en vez de arriesgar un duplicado.
 */
async function ensureEmailAvailable(
	admin: ReturnType<typeof getSupabaseAdminClient>,
	userId: string,
	email: string,
): Promise<void> {
	const perPage = 100;
	let page = 1;
	for (;;) {
		const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
		if (error) {
			logger.warn(`Profile email check failed: ${error.message}`);
			throw ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		}
		const users = data.users ?? [];
		const taken = users.some(
			(user) =>
				user.id !== userId && (user.email ?? '').toLowerCase() === email,
		);
		if (taken) throw ApiError.conflict('This email is already registered');
		if (users.length < perPage) return;
		page += 1;
	}
}

/**
 * Comprueba que el nombre visible no lo tiene otro piloto, en los dos
 * sitios donde vive: el `user_metadata` de Auth (fuente de identidad)
 * y la columna `name` de `profiles` (copia de lectura, cubre filas
 * escritas a mano o desincronizadas). Comparación insensible a
 * mayúsculas para evitar suplantaciones por confusión ("Ada" bloquea
 * "ada"). Falla cerrado: si el proveedor o la base no contestan, 503
 * en vez de arriesgar un duplicado.
 */
async function ensureNameAvailable(
	admin: ReturnType<typeof getSupabaseAdminClient>,
	userId: string | null,
	name: string,
): Promise<void> {
	const wanted = name.toLowerCase();
	const perPage = 100;
	let page = 1;
	for (;;) {
		const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
		if (error) {
			logger.warn(`Profile name check failed: ${error.message}`);
			throw ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		}
		const users = data.users ?? [];
		const taken = users.some(
			(user) =>
				user.id !== userId && metadataName(user).toLowerCase() === wanted,
		);
		if (taken) throw ApiError.conflict('This name is already taken');
		if (users.length < perPage) break;
		page += 1;
	}
	const owner = await withAdminDb((db) => findProfileNameOwner(db, wanted));
	if (owner !== null && owner !== userId) {
		throw ApiError.conflict('This name is already taken');
	}
}

/**
 * Errores del cambio de email/nombre en la Admin API. El duplicado que
 * se cuela hasta aquí (carrera con la comprobación previa) sale como
 * 409, igual que en el registro.
 */
function mapProfileEmailError(error: {
	code?: string;
	status?: number;
	message?: string;
}): ApiError {
	const { code, status, message } = error;
	logger.warn(
		`Profile update rejected by Supabase (code=${code ?? 'unknown'}, status=${status ?? '-'})`,
	);
	if (
		code === 'email_exists' ||
		code === 'user_already_exists' ||
		(status === 422 &&
			/already (been )?registered|already exists|already in use/i.test(
				message ?? '',
			))
	) {
		return ApiError.conflict('This email is already registered');
	}
	if (code === 'too_many_requests' || status === 429) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (status && status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	if (message && status && status >= 400 && status < 500) {
		return ApiError.badRequest(message);
	}
	return ApiError.badRequest('Profile update failed');
}

/**
 * `GET /api/auth/me` — resuelve el usuario del access token Bearer.
 * `getUser(token)` valida contra el servidor de Auth (no solo el JWT),
 * así que un token caducado o revocado se rechaza aquí. El perfil se
 * lee de la tabla `profiles`, así que el login lo trae sin llamadas
 * extra del cliente.
 */
export async function getCurrentUser(accessToken: string): Promise<User> {
	const user = await fetchAuthUser(accessToken);
	const view = await withUserDb(user.id, (db) => findProfile(db, user.id));
	return toPublicUser(user, view);
}

/**
 * Resuelve un nombre de usuario a su email para el login. Comparación
 * exacta insensible a mayúsculas sobre el `user_metadata` de Auth
 * (fuente de identidad). Un nombre desconocido o ambiguo (duplicado
 * heredado) responde igual que una contraseña mala: 401 genérico sin
 * filtrar si existe. Si el proveedor no contesta, 503.
 */
async function resolveEmailForUsername(username: string): Promise<string> {
	const wanted = username.toLowerCase();
	const admin = getSupabaseAdminClient();
	const perPage = 100;
	let page = 1;
	const hits: string[] = [];
	for (;;) {
		const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
		if (error) {
			logger.warn(`Username login lookup failed: ${error.message}`);
			throw ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		}
		const users = data.users ?? [];
		for (const user of users) {
			if (metadataName(user).toLowerCase() === wanted && user.email) {
				hits.push(user.email);
			}
		}
		if (users.length < perPage) break;
		page += 1;
	}
	if (hits.length !== 1 || !hits[0])
		throw mapLoginError({ code: 'invalid_credentials' });
	return hits[0];
}

/** Nombre visible del `user_metadata` del proveedor ('' si no hay). */
function metadataName(user: { user_metadata: unknown }): string {
	const metadata = user.user_metadata as Record<string, unknown> | null;
	return typeof metadata?.name === 'string' ? metadata.name : '';
}

/**
 * Valida el token contra el servidor de Auth y devuelve el usuario del
 * proveedor. Punto único de resolución de identidad para getCurrentUser,
 * updateSettings y los servicios que necesitan el user_id (p. ej. friends).
 */
export async function fetchAuthUser(
	accessToken: string,
): Promise<SupabaseUser> {
	const supabase = getSupabaseClient();
	const { data, error } = await supabase.auth.getUser(accessToken);
	if (error || !data.user)
		throw ApiError.unauthorized('Invalid or expired token');
	return data.user;
}

/**
 * Mapea el usuario de Supabase al modelo público y lo valida con su
 * esquema: si algún día Supabase cambia una forma, falla aquí y no se
 * cuela un objeto raro por la API. El perfil llega de la tabla
 * `profiles` (valores por defecto cuando la cuenta aún no tiene fila).
 * El nombre prefiere la copia de `profiles` y cae a `user_metadata`.
 */
export function toPublicUser(user: SupabaseUser, view: ProfileView): User {
	const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
	return userSchema.parse({
		id: user.id,
		email: user.email ?? '',
		name: view.name ?? metadataText(metadata.name),
		theme: view.theme,
		avatar: view.avatar,
		level: view.level,
		avatarUrl: view.avatarUrl,
		createdAt: user.created_at,
		lastSignInAt: user.last_sign_in_at ?? null,
	});
}

/**
 * Perfil público de otro piloto: identidad de Auth sin correo ni fechas
 * de sesión, más el perfil de `profiles`.
 */
export function toPublicPilot(
	user: SupabaseUser,
	view: ProfileView,
): PublicUser {
	const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
	return {
		id: user.id,
		name: view.name ?? metadataText(metadata.name),
		theme: view.theme,
		avatar: view.avatar,
		level: view.level,
		avatarUrl: view.avatarUrl,
		createdAt: user.created_at,
	};
}

/** Texto recortado no vacío, o null (requisito del nombre visible). */
function metadataText(value: unknown): string | null {
	const parsed = z.string().trim().min(1).safeParse(value);
	return parsed.success ? parsed.data : null;
}

/** Mapea la sesión de Supabase a camelCase del contrato público. */
export function toSession(session: SupabaseSession): Session {
	return sessionSchema.parse({
		accessToken: session.access_token,
		refreshToken: session.refresh_token,
		tokenType: session.token_type,
		expiresIn: session.expires_in,
		expiresAt: session.expires_at ?? 0,
	});
}

/**
 * Traduce los errores de registro de Supabase Auth a nuestro formato.
 * Los códigos del proveedor varían entre versiones, así que el email ya
 * registrado se detecta por código y, en su defecto, por status 422 con
 * mensaje de "already registered".
 */
export function mapRegisterError(error: {
	code?: string;
	status?: number;
	message?: string;
}): ApiError {
	const { code, status, message } = error;
	logger.warn(
		`Register rejected by Supabase (code=${code ?? 'unknown'}, status=${status ?? '-'})`,
	);

	if (
		code === 'user_already_exists' ||
		code === 'email_exists' ||
		(status === 422 &&
			/already (been )?registered|already exists/i.test(message ?? ''))
	) {
		return ApiError.conflict('This email is already registered');
	}
	if (code === 'too_many_requests' || status === 429) {
		// Se pasa el mensaje del proveedor ("Email rate limit exceeded",
		// ...): distingue un límite de emails de uno de peticiones, y eso
		// determina el remedio. Como en el resto de 4xx, es seguro.
		return ApiError.tooManyRequests(
			message || 'Too many attempts. Try again later',
		);
	}
	if (status && status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	if (code === 'weak_password' || status === 422) {
		// El mensaje del proveedor ("Password should be at least 6
		// characters") es útil y no sensible: se pasa tal cual.
		return ApiError.badRequest(
			message || 'Password does not meet the requirements',
		);
	}
	// Los 4xx restantes del proveedor son mensajes de validación
	// pensados para el usuario ("Signups not allowed...", ...): se pasan
	// tal cual para que el error se autodiagnostique en vez de colapsar
	// en un genérico que no dice nada.
	if (message && status && status >= 400 && status < 500) {
		return ApiError.badRequest(message);
	}
	return ApiError.badRequest('Registration failed');
}

/**
 * Traduce los errores de login de Supabase Auth a nuestro formato, con
 * un código estable por causa para que el frontend pueda elegir el
 * mensaje que enseña.
 *
 * Los códigos del proveedor se han comprobado contra este proyecto
 * (`invalid_credentials`, `email_not_confirmed` y `user_banned`; los
 * tres llegan con status 400). Como las versiones de GoTrue cambian
 * los códigos, el mensaje del proveedor se usa como red de seguridad.
 *
 * Regla de seguridad: **nunca se revela si un email existe**. Un email
 * inexistente y una contraseña mala traen el mismo código de
 * Supabase (`invalid_credentials`) y aquí salen idénticos.
 */
export function mapLoginError(error: {
	code?: string;
	status?: number;
	message?: string;
}): ApiError {
	const { code, status, message } = error;
	logger.warn(
		`Login rejected by Supabase (code=${code ?? 'unknown'}, status=${status ?? '-'})`,
	);

	switch (code) {
		case 'invalid_credentials':
		case 'user_not_found':
		case 'email_exists':
			// Mismo 401 y mismo código para los dos: no revelamos qué
			// emails existen.
			return loginError(401, 'INVALID_CREDENTIALS');
		case 'email_not_confirmed':
		case 'provider_email_needs_verification':
			return loginError(403, 'EMAIL_NOT_CONFIRMED');
		case 'user_banned':
			return loginError(403, 'ACCOUNT_DISABLED');
		case 'too_many_requests':
		case 'over_request_rate_limit':
		case 'over_email_send_rate_limit':
			return ApiError.tooManyRequests('Too many attempts. Try again later');
		case 'email_provider_disabled':
		case 'phone_provider_disabled':
		case 'provider_disabled':
		case 'signup_disabled':
			// Configuración del proyecto, no culpa de quien entra: se
			// responde como servicio caído para que la UI lo reintente.
			return ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		case 'validation_failed':
			return ApiError.badRequest(message || 'Invalid email or password');
	}

	// Sin código reconocible: se decide por el status y, si no, por el
	// texto del proveedor.
	if (status === 429) {
		return ApiError.tooManyRequests('Too many attempts. Try again later');
	}
	if (status && status >= 500) {
		return ApiError.serviceUnavailable(
			'The authentication service is unavailable',
		);
	}
	if (message && /not\s+confirmed/i.test(message)) {
		return loginError(403, 'EMAIL_NOT_CONFIRMED');
	}
	if (message && /banned|disabled/i.test(message)) {
		return loginError(403, 'ACCOUNT_DISABLED');
	}
	return loginError(401, 'INVALID_CREDENTIALS');
}

/**
 * Error de login con su código estable. El mensaje es el que ve la
 * persona si el frontend lo muestra tal cual; el frontend que quiere
 * traducirlo decide por el código.
 */
function loginError(status: number, code: LoginErrorCode): ApiError {
	return new ApiError(status, code, LOGIN_ERROR_MESSAGES[code]);
}

const LOGIN_ERROR_MESSAGES: Record<LoginErrorCode, string> = {
	INVALID_CREDENTIALS: 'Invalid email or password',
	EMAIL_NOT_CONFIRMED: 'Confirm your email before signing in',
	ACCOUNT_DISABLED: 'This account is disabled',
};
