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
	type GoogleCodeExchangeRequest,
	type GoogleLoginRequest,
	type GoogleLoginResponse,
	type GoogleOAuthUrlResponse,
	type PasswordRecoverRequest,
	type PasswordRecoverResponse,
	type AccountLookupRequest,
	type AccountLookupResponse,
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
 * EN: Signs in with email or username and returns user plus session.
 * ES: Inicia sesión con email o nombre y devuelve usuario más sesión.
 * @param credentials EN: Login request with email or username and password. / ES: Petición de login con email o nombre y contraseña.
 * @returns EN: Public user and session pair. / ES: Par de usuario público y sesión.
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

	const view = await withUserDb(data.user.id, (db) =>
		findProfile(db, data.user.id),
	);
	return {
		user: toPublicUser(data.user, view),
		session: toSession(data.session),
	};
}

/**
 * EN: Creates the Auth account and profile row, reporting email-confirmation state.
 * ES: Crea la cuenta en Auth y la fila de perfil, indicando si falta confirmar el email.
 * @param input EN: Register request with email, password and name. / ES: Petición de registro con email, contraseña y nombre.
 * @returns EN: Public user, session or null, and confirmation flag. / ES: Usuario público, sesión o null, y bandera de confirmación.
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

	await ensureProfileRowBestEffort(data.user.id, input.name, data.session);

	return {
		user: toPublicUser(data.user, await readProfileView(data.user.id)),
		session: data.session ? toSession(data.session) : null,
		emailConfirmationRequired: !data.session,
	};
}

/**
 * EN: Exchanges a Google idToken for a Supabase session, merging existing accounts.
 * ES: Canjea un idToken de Google por sesión de Supabase, unificando cuentas existentes.
 * @param input EN: Google login request carrying the idToken. / ES: Petición de login Google con el idToken.
 * @returns EN: Public user and session pair. / ES: Par de usuario público y sesión.
 */
export async function loginWithGoogle(
	input: GoogleLoginRequest,
): Promise<GoogleLoginResponse> {
	const supabase = getSupabaseClient();
	let result = await supabase.auth.signInWithIdToken({
		provider: 'google',
		token: input.idToken,
	});

	if (result.error && isEmailAlreadyRegistered(result.error)) {
		if (await prepareGoogleAccountMerge(input.idToken)) {
			result = await supabase.auth.signInWithIdToken({
				provider: 'google',
				token: input.idToken,
			});
			if (result.error && isEmailAlreadyRegistered(result.error)) {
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

/** Cuánto se espera al endpoint de tokens de Google (ms). */
const GOOGLE_TOKEN_EXCHANGE_TIMEOUT_MS = 10_000;

/**
 * Orígenes en desarrollo donde el frontend puede recibir el callback
 * de Google (Docker HTTPS del padre y `next dev` clásico). En
 * producción mandan `FRONTEND_URL`/`CORS_ORIGIN`; estos solo se suman.
 */
const GOOGLE_EXCHANGE_DEV_ORIGINS = [
	'http://localhost:5500',
	'https://localhost:8443',
	'http://127.0.0.1:5500',
	'https://127.0.0.1:8443',
];

/**
 * EN: Reports whether a redirect URI may be redeemed here: our callback path on a configured (or dev) origin.
 * ES: Dice si un redirect URI puede canjearse aquí: nuestro callback en un origen configurado (o de desarrollo).
 * @param redirectUri EN: The redirect URI sent at authorize time. / ES: El redirect URI usado al autorizar.
 * @returns EN: True when the origin is allowed and the path is the callback. / ES: True si el origen está permitido y la ruta es el callback.
 */
function isAllowedGoogleExchangeRedirectUri(redirectUri: string): boolean {
	let url: URL;

	try {
		url = new URL(redirectUri);
	} catch {
		return false;
	}

	if (url.pathname !== '/api/auth/google/callback') return false;

	const env = validateEnv();
	const allowed = new Set(GOOGLE_EXCHANGE_DEV_ORIGINS);

	for (const configured of [env.FRONTEND_URL, ...env.CORS_ORIGIN]) {
		if (!configured) continue;
		try {
			allowed.add(new URL(configured).origin);
		} catch {
			// Una variable mal formada no amplía la lista: se ignora.
		}
	}

	return allowed.has(url.origin);
}

/**
 * EN: Exchanges a redirect-flow Google code for a session via an idToken.
 * ES: Canjea un `code` del flujo redirect de Google por una sesión vía idToken.
 * @param input EN: The authorization code and the exact redirect URI used. / ES: El code de autorización y el redirect URI exacto empleado.
 * @returns EN: Public user and session pair, like `loginWithGoogle`. / ES: Usuario público y sesión, igual que `loginWithGoogle`.
 */
export async function loginWithGoogleCode(
	input: GoogleCodeExchangeRequest,
): Promise<GoogleLoginResponse> {
	const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = validateEnv();

	if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
		throw ApiError.serviceUnavailable(
			'Google sign-in is not configured on the server',
		);
	}

	if (!isAllowedGoogleExchangeRedirectUri(input.redirectUri)) {
		throw ApiError.badRequest('redirectUri is not an allowed Google callback');
	}

	let response: Response;

	try {
		response = await fetch('https://oauth2.googleapis.com/token', {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({
				grant_type: 'authorization_code',
				code: input.code,
				client_id: GOOGLE_CLIENT_ID,
				client_secret: GOOGLE_CLIENT_SECRET,
				redirect_uri: input.redirectUri,
			}),
			signal: AbortSignal.timeout(GOOGLE_TOKEN_EXCHANGE_TIMEOUT_MS),
		});
	} catch (error) {
		logger.warn(`Google code exchange did not respond: ${String(error)}`);
		throw ApiError.serviceUnavailable('Google sign-in is unavailable');
	}

	if (!response.ok) {
		logger.warn(
			`Google code exchange rejected the code (HTTP ${response.status})`,
		);
		throw ApiError.unauthorized('Google sign-in code exchange failed');
	}

	const payload = (await response.json()) as Record<string, unknown>;
	const idToken = typeof payload.id_token === 'string' ? payload.id_token : '';

	if (!idToken) {
		throw ApiError.unauthorized('Google sign-in code exchange failed');
	}

	return loginWithGoogle({ idToken });
}

/** Códigos de Supabase que significan "ese correo ya tiene cuenta". */
const ALREADY_REGISTERED_CODES = new Set([
	'user_already_exists',
	'email_exists',
]);

/**
 * EN: Reports whether a Supabase error means the email is already registered.
 * ES: Indica si un error de Supabase significa que el correo ya está registrado.
 * @param error EN: Supabase error with code and message. / ES: Error de Supabase con código y mensaje.
 *  * @returns EN: True on code match, otherwise the message-pattern result. / ES: True si coincide el código, si no el resultado del patrón del mensaje.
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
 * EN: Verifies the Google token and confirms the existing email so Supabase can link.
 * ES: Verifica el token de Google y confirma el email existente para que Supabase enlace.
 * @param idToken EN: Google idToken to verify. / ES: idToken de Google a verificar.
 *  * @returns EN: True when the merge was prepared or already possible; false when the token is unverifiable or no account exists. / ES: True cuando la unificación quedó preparada o ya era posible; false si el token no se verifica o no hay cuenta.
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
 * EN: Validates the idToken against Google tokeninfo and returns email claims.
 * ES: Valida el idToken contra tokeninfo de Google y devuelve los claims del correo.
 * @param idToken EN: Google idToken to validate. / ES: idToken de Google a validar.
 *  * @returns EN: Email claims on success; null when Google rejects the token or the email is missing. / ES: Claims del correo si vale; null si Google rechaza el token o falta el correo.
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
 * EN: Builds the Google consent URL for the redirect flow.
 * ES: Construye la URL de consentimiento de Google para el flujo redirect.
 * @param redirectTo EN: Optional frontend URL receiving the session. / ES: URL opcional del frontend que recibe la sesión.
 * @returns EN: Object with the consent URL. / ES: Objeto con la URL de consentimiento.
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

/**
 * EN: Reads the display name from Google metadata.
 * ES: Lee el nombre visible de la metadata de Google.
 * @param user EN: Supabase user carrying provider metadata. / ES: Usuario de Supabase con la metadata del proveedor.
 *  * @returns EN: First valid metadata name; null when absent. / ES: Primer nombre válido de la metadata; null si no hay.
 */
function googleDisplayName(user: SupabaseUser): string | null {
	const metadata = (user.user_metadata ?? {}) as Record<string, unknown>;
	for (const key of ['full_name', 'name']) {
		const parsed = z.string().trim().min(1).max(50).safeParse(metadata[key]);
		if (parsed.success) return parsed.data;
	}
	return null;
}

/**
 * EN: Uses the email local part as a last-resort display name.
 * ES: Usa la parte local del email como nombre visible de último recurso.
 * @param user EN: Supabase user carrying the email. / ES: Usuario de Supabase con el correo.
 *  * @returns EN: Email local part; null when the email is missing. / ES: Parte local del email; null si falta el correo.
 */
function emailPrefix(user: SupabaseUser): string | null {
	const prefix = (user.email ?? '').split('@')[0]?.trim().slice(0, 50);
	return prefix ? prefix : null;
}

/**
 * EN: Creates the profile row after Google sign-in without failing login.
 * ES: Crea la fila de perfil tras entrar con Google sin romper el login.
 * @param userId EN: Id of the signing-in user. / ES: Id del usuario que entra.
 * @param preferredName EN: Preferred display name or null. / ES: Nombre visible preferido o null.
 * @param session EN: Supabase session or null. / ES: Sesión de Supabase o null.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Returns a free display name, deriving a fallback when taken.
 * ES: Devuelve un nombre libre, derivando uno alternativo si está cogido.
 * @param userId EN: Id of the signing-in user. / ES: Id del usuario que entra.
 * @param preferred EN: Preferred display name or null. / ES: Nombre visible preferido o null.
 *  * @returns EN: Preferred name when free, derived fallback when taken, or null when unusable. / ES: Nombre preferido si libre, alternativa derivada si cogido, o null si no sirve.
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

/**
 * EN: Checks Auth and profiles for another pilot using the name.
 * ES: Comprueba en Auth y profiles si otro piloto usa el nombre.
 * @param userId EN: Id of the current user to exclude. / ES: Id del usuario actual a excluir.
 * @param name EN: Display name to check. / ES: Nombre visible a comprobar.
 *  * @returns EN: True when another pilot owns the name or lookups fail; otherwise the profiles-table result. / ES: True si otro piloto tiene el nombre o fallan las búsquedas; si no el resultado de la tabla profiles.
 */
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
 * EN: Finds the Auth user with the given email by paging listUsers.
 * ES: Busca el usuario de Auth con ese correo paginando listUsers.
 * @param email EN: Email to look up case-insensitively. / ES: Correo a buscar sin distinguir mayúsculas.
 *  * @returns EN: Matching Auth user; null on lookup failure or when no page contains the email. / ES: Usuario de Auth coincidente; null si falla la búsqueda o ninguna página trae el correo.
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

/**
 * EN: Parses an http(s) URL or returns null.
 * ES: Parsea una URL http(s) o devuelve null.
 * @param value EN: Raw URL string to parse. / ES: Cadena URL a parsear.
 *  * @returns EN: URL object for http(s) input; null otherwise. / ES: Objeto URL si la entrada es http(s); null si no.
 */
function parseHttpUrl(value: string): URL | null {
	try {
		const url = new URL(value);
		return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
	} catch {
		return null;
	}
}

/**
 * EN: Reports whether an origin is loopback or unparsable.
 * ES: Indica si un origen es loopback o no parseable.
 * @param origin EN: Origin string to evaluate. / ES: Cadena de origen a evaluar.
 *  * @returns EN: True for localhost, 127.0.0.1, ::1 or unparsable input. / ES: True para localhost, 127.0.0.1, ::1 o entrada no parseable.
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

/**
 * EN: Returns the first CORS origin without trailing slashes.
 * ES: Devuelve el primer origen CORS sin barras finales.
 * @returns EN: Cleaned origin or empty string. / ES: Origen limpio o cadena vacía.
 */
function corsWebOrigin(): string {
	return (validateEnv().CORS_ORIGIN[0] ?? '').replace(/\/+$/, '');
}

/**
 * EN: Chooses the recovery email redirectTo for prod or dev.
 * ES: Elige el redirectTo del email de recuperación para prod o dev.
 * @param clientRedirect EN: Client-requested redirect URL or undefined. / ES: URL de redirección pedida por el cliente o undefined.
 *  * @returns EN: Configured FRONTEND_URL origin, production CORS origin, or the client value in dev; undefined without a valid production origin. / ES: Origen de FRONTEND_URL configurado, origen CORS de producción, o el valor del cliente en dev; undefined sin origen válido en producción.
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

/**
 * EN: Joins an origin with the client path or the default reset path.
 * ES: Une un origen con el path del cliente o la ruta de reseteo por defecto.
 * @param origin EN: Base origin to build from. / ES: Origen base para construir.
 * @param clientRedirect EN: Client URL providing the path or undefined. / ES: URL del cliente que aporta el path o undefined.
 *  * @returns EN: Origin joined with the client path, or with the default reset path. / ES: Origen unido al path del cliente, o a la ruta de reseteo por defecto.
 */
function withOrigin(origin: string, clientRedirect?: string): string {
	if (!clientRedirect) return `${origin}${RECOVERY_RESET_PATH}`;
	const target = parseHttpUrl(clientRedirect);
	if (!target) return `${origin}${RECOVERY_RESET_PATH}`;
	return `${origin}${target.pathname}${target.search}`;
}

/**
 * EN: Requests the recovery email, always answering sent to avoid enumeration.
 * ES: Pide el email de recuperación, respondiendo siempre sent para evitar enumeración.
 * @param input EN: Recovery request with email and optional redirectTo. / ES: Petición de recuperación con email y redirectTo opcional.
 * @returns EN: Always { sent: true }. / ES: Siempre { sent: true }.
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
	}

	return { sent: true };
}

/**
 * EN: Sets the new password from a recovery token and revokes other sessions.
 * ES: Fija la contraseña nueva desde el token de recuperación y revoca otras sesiones.
 * @param input EN: Reset request with token and new password. / ES: Petición de reseteo con token y contraseña nueva.
 * @returns EN: Object with reset true. / ES: Objeto con reset true.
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
 * EN: Revokes sessions after reset without failing the reset.
 * ES: Revoca sesiones tras el reseteo sin fallar el reseteo.
 * @param accessToken EN: Recovery access token authorizing the logout. / ES: Token de acceso de recuperación que autoriza el logout.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Maps password-change provider errors to ApiError.
 * ES: Mapea errores del proveedor al cambiar contraseña a ApiError.
 * @param error EN: Supabase error with code, status and message. / ES: Error de Supabase con código, status y mensaje.
 *  * @returns EN: 429 on rate limit, 503 on provider outage, the provider message on 4xx, or generic 500. / ES: 429 con rate limit, 503 si el proveedor cae, mensaje del proveedor en 4xx, o 500 genérico.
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
 * EN: Maps OAuth provider errors to ApiError.
 * ES: Mapea errores del proveedor OAuth a ApiError.
 * @param error EN: Supabase error with code, status and message. / ES: Error de Supabase con código, status y mensaje.
 *  * @returns EN: 503 when the provider is disabled or down, 429 on rate limit, 401 expired or invalid Google token otherwise. / ES: 503 si el proveedor está desactivado o caído, 429 con rate limit, 401 por token Google caducado o inválido si no.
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
 * EN: Creates the profile row after register without failing signup.
 * ES: Crea la fila de perfil tras el registro sin romper el alta.
 * @param userId EN: Id of the new user. / ES: Id del usuario nuevo.
 * @param name EN: Visible name stored at register. / ES: Nombre visible guardado en el registro.
 * @param session EN: Supabase session or null. / ES: Sesión de Supabase o null.
 * @returns EN: Nothing. / ES: Nada.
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

/**
 * EN: Reads the profile view or returns defaults.
 * ES: Lee la vista de perfil o devuelve valores por defecto.
 * @param userId EN: Id of the user whose profile is read. / ES: Id del usuario cuyo perfil se lee.
 *  * @returns EN: Stored profile view; defaults when unreadable. / ES: Vista de perfil guardada; valores por defecto si no se lee.
 */
async function readProfileView(userId: string): Promise<ProfileView> {
	try {
		return await withUserDb(userId, (db) => findProfile(db, userId));
	} catch {
		return emptyProfileView();
	}
}

/**
 * EN: Revokes the session via the Auth logout endpoint.
 * ES: Revoca la sesión vía el endpoint logout de Auth.
 * @param accessToken EN: User access token to revoke. / ES: Token de acceso del usuario a revocar.
 * @param scope EN: Local scope or global for all sessions. / ES: Scope local o global para todas las sesiones.
 * @returns EN: Object with loggedOut true and scope. / ES: Objeto con loggedOut true y scope.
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
 * EN: Deletes the Auth account idempotently, retrying once after clearing rows.
 * ES: Borra la cuenta de Auth de forma idempotente, reintentando una vez tras limpiar filas.
 * @param userId EN: Id of the user to delete. / ES: Id del usuario a borrar.
 *  * @returns EN: { deleted: true } when already gone, on first success, or after the retry. / ES: { deleted: true } si ya no existía, al primer intento, o tras el reintento.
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
 * EN: Clears pilot rows before the delete retry without failing.
 * ES: Limpia las filas del piloto antes del reintento sin fallar.
 * @param userId EN: Id of the user whose rows are cleared. / ES: Id del usuario cuyas filas se limpian.
 * @returns EN: Nothing. / ES: Nada.
 */
async function clearUserDataBestEffort(userId: string): Promise<void> {
	try {
		await withAdminDb((db) => deleteAllUserData(db, userId));
	} catch (error) {
		logger.warn(`User data cleanup skipped for ${userId}: ${String(error)}`);
	}
}

/**
 * EN: Formats a Supabase error code, status and message for logs.
 * ES: Formatea código, status y mensaje de un error de Supabase para logs.
 * @param error EN: Supabase error with code, status and message. / ES: Error de Supabase con código, status y mensaje.
 * @returns EN: Single-line log description. / ES: Descripción de una línea para el log.
 */
function describeError(error: {
	code?: string;
	status?: number;
	message?: string;
}): string {
	return `code=${error.code ?? 'unknown'}, status=${error.status ?? '-'}${
		error.message ? `, message=${error.message}` : ''
	}`;
}

/**
 * EN: Reports whether an error means the user does not exist.
 * ES: Indica si un error significa que el usuario no existe.
 * @param error EN: Supabase error with code and status. / ES: Error de Supabase con código y status.
 * @returns EN: True for unknown-user errors. / ES: True para errores de usuario inexistente.
 */
function isUserNotFound(error: { code?: string; status?: number }): boolean {
	return error.code === 'user_not_found' || error.status === 404;
}

/**
 * EN: Maps account-deletion provider errors to ApiError.
 * ES: Mapea errores del proveedor al borrar cuenta a ApiError.
 * @param error EN: Supabase error with code, status and message. / ES: Error de Supabase con código, status y mensaje.
 *  * @returns EN: 429 on rate limit, 503 on provider outage, or generic 500 hiding config details. / ES: 429 con rate limit, 503 si el proveedor cae, o 500 genérico sin detalles de configuración.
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
 * EN: Extracts stored theme and avatar from a validated user.
 * ES: Extrae tema y avatar guardados de un usuario ya validado.
 * @param user EN: Already validated public user. / ES: Usuario público ya validado.
 * @returns EN: Stored theme and avatar settings. / ES: Ajustes guardados de tema y avatar.
 */
export function getSettings(user: User): UserSettings {
	return { theme: user.theme, avatar: user.avatar };
}

/**
 * EN: Saves theme and/or avatar for the token owner.
 * ES: Guarda tema y/o avatar del dueño del token.
 * @param accessToken EN: Owner access token. / ES: Token de acceso del dueño.
 * @param input EN: Settings patch with theme and/or avatar. / ES: Parche de ajustes con tema y/o avatar.
 * @returns EN: Updated settings. / ES: Ajustes actualizados.
 */
export async function updateSettings(
	accessToken: string,
	input: UpdateSettingsRequest,
): Promise<UserSettings> {
	const user = await fetchAuthUser(accessToken);
	return withUserDb(user.id, (db) => saveSettings(db, user.id, input));
}

/**
 * EN: Updates the visible name and/or email of the token owner.
 * ES: Actualiza el nombre visible y/o correo del dueño del token.
 * @param accessToken EN: Owner access token. / ES: Token de acceso del dueño.
 * @param input EN: Profile patch with name and/or email. / ES: Parche de perfil con nombre y/o correo.
 * @returns EN: Updated user and confirmation flag. / ES: Usuario actualizado y bandera de confirmación.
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
 * EN: Ensures no other account owns the email, failing closed.
 * ES: Comprueba que ningún otro tenga el correo, fallando cerrado.
 * @param admin EN: Supabase admin client for lookups. / ES: Cliente admin de Supabase para búsquedas.
 * @param userId EN: Id of the current user to exclude. / ES: Id del usuario actual a excluir.
 * @param email EN: Email to check. / ES: Correo a comprobar.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Ensures no other pilot owns the visible name, failing closed.
 * ES: Comprueba que ningún otro piloto tenga el nombre, fallando cerrado.
 * @param admin EN: Supabase admin client for lookups. / ES: Cliente admin de Supabase para búsquedas.
 * @param userId EN: Id of the current user to exclude or null. / ES: Id del usuario actual a excluir o null.
 * @param name EN: Visible name to check. / ES: Nombre visible a comprobar.
 * @returns EN: Nothing. / ES: Nada.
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
 * EN: Maps profile email/name provider errors to ApiError.
 * ES: Mapea errores del proveedor al cambiar email/nombre a ApiError.
 * @param error EN: Supabase error with code, status and message. / ES: Error de Supabase con código, status y mensaje.
 *  * @returns EN: 409 on duplicate, 429 on rate limit, 503 on provider outage, the provider message on other 4xx, or generic 400. / ES: 409 si duplicado, 429 con rate limit, 503 si el proveedor cae, mensaje del proveedor en otros 4xx, o 400 genérico.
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
 * EN: Resolves the user behind a valid access token.
 * ES: Resuelve el usuario tras un access token válido.
 * @param accessToken EN: Bearer access token to validate. / ES: Token de acceso portador a validar.
 * @returns EN: Validated public user. / ES: Usuario público validado.
 */
export async function getCurrentUser(accessToken: string): Promise<User> {
	const user = await fetchAuthUser(accessToken);
	const view = await withUserDb(user.id, (db) => findProfile(db, user.id));
	return toPublicUser(user, view);
}

/**
 * EN: Tells whether an account exists for an email or a username (identifier-first login).
 * ES: Dice si hay una cuenta con ese correo o ese nombre (login por pasos).
 * @param input EN: Lookup request with the typed identifier. / ES: Petición con lo que se escribió.
 * @returns EN: { exists } for that email (when it has an @) or username. / ES: { exists } para ese correo (si lleva @) o nombre.
 */
export async function lookupAccount(
	input: AccountLookupRequest,
): Promise<AccountLookupResponse> {
	const wanted = input.identifier;
	const byEmail = wanted.includes('@');
	const admin = getSupabaseAdminClient();
	const perPage = 100;
	let page = 1;
	for (;;) {
		const { data, error } = await admin.auth.admin.listUsers({ page, perPage });
		if (error) {
			logger.warn(`Account lookup failed: ${error.message}`);
			throw ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		}
		const users = data.users ?? [];
		const found = users.some((user) =>
			byEmail
				? (user.email ?? '').toLowerCase() === wanted
				: metadataName(user).toLowerCase() === wanted,
		);
		if (found) return { exists: true };
		if (users.length < perPage) return { exists: false };
		page += 1;
	}
}

/**
 * EN: Resolves a username to its email for login.
 * ES: Resuelve un nombre de usuario a su email para el login.
 * @param username EN: Visible name to resolve. / ES: Nombre visible a resolver.
 * @returns EN: Email of the matching account. / ES: Email de la cuenta coincidente.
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

/**
 * EN: Reads the visible name from provider user_metadata.
 * ES: Lee el nombre visible del user_metadata del proveedor.
 * @param user EN: Object carrying user_metadata. / ES: Objeto con user_metadata.
 *  * @returns EN: Metadata name string; empty string when absent. / ES: Nombre de la metadata; cadena vacía si no hay.
 */
function metadataName(user: { user_metadata: unknown }): string {
	const metadata = user.user_metadata as Record<string, unknown> | null;
	return typeof metadata?.name === 'string' ? metadata.name : '';
}

/**
 * EN: Validates the token against Auth and returns the provider user.
 * ES: Valida el token contra Auth y devuelve el usuario del proveedor.
 * @param accessToken EN: Bearer access token to validate. / ES: Token de acceso portador a validar.
 * @returns EN: Supabase provider user. / ES: Usuario del proveedor Supabase.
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
 * EN: Maps a Supabase user plus profile view to the public User.
 * ES: Mapea un usuario de Supabase más vista de perfil al User público.
 * @param user EN: Supabase provider user. / ES: Usuario del proveedor Supabase.
 * @param view EN: Profile view with stored settings. / ES: Vista de perfil con ajustes guardados.
 * @returns EN: Validated public user. / ES: Usuario público validado.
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
 * EN: Maps a Supabase user plus profile view to another pilot's public data.
 * ES: Mapea un usuario de Supabase más perfil a datos públicos de otro piloto.
 * @param user EN: Supabase provider user. / ES: Usuario del proveedor Supabase.
 * @param view EN: Profile view with stored settings. / ES: Vista de perfil con ajustes guardados.
 * @returns EN: Public pilot without email or session dates. / ES: Piloto público sin correo ni fechas de sesión.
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

/**
 * EN: Returns trimmed non-empty text or null.
 * ES: Devuelve texto recortado no vacío o null.
 * @param value EN: Raw value to normalize. / ES: Valor bruto a normalizar.
 *  * @returns EN: Trimmed non-empty text; null otherwise. / ES: Texto recortado no vacío; null si no.
 */
function metadataText(value: unknown): string | null {
	const parsed = z.string().trim().min(1).safeParse(value);
	return parsed.success ? parsed.data : null;
}

/**
 * EN: Maps a Supabase session to the public camelCase contract.
 * ES: Mapea una sesión de Supabase al contrato público en camelCase.
 * @param session EN: Supabase session with tokens. / ES: Sesión de Supabase con tokens.
 * @returns EN: Validated public session. / ES: Sesión pública validada.
 */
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
 * EN: Maps Supabase register errors to ApiError with stable semantics.
 * ES: Mapea errores de registro de Supabase a ApiError con semántica estable.
 * @param error EN: Supabase error with code, status and message. / ES: Error de Supabase con código, status y mensaje.
 *  * @returns EN: 409 when taken, 429 with the provider message when limited, 503 when down, 400 with the provider message on validation failures, or generic 400. / ES: 409 si tomado, 429 con mensaje del proveedor si limitado, 503 si caído, 400 con mensaje del proveedor en fallos de validación, o 400 genérico.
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
		return ApiError.badRequest(
			message || 'Password does not meet the requirements',
		);
	}
	if (message && status && status >= 400 && status < 500) {
		return ApiError.badRequest(message);
	}
	return ApiError.badRequest('Registration failed');
}

/**
 * EN: Maps Supabase login errors to ApiError without revealing emails.
 * ES: Mapea errores de login de Supabase a ApiError sin revelar correos.
 * @param error EN: Supabase error with code, status and message. / ES: Error de Supabase con código, status y mensaje.
 *  * @returns EN: 401 INVALID_CREDENTIALS on bad credentials, 403 EMAIL_NOT_CONFIRMED or ACCOUNT_DISABLED, 429 when limited, 503 when down, or 400 on invalid input. / ES: 401 INVALID_CREDENTIALS con credenciales malas, 403 EMAIL_NOT_CONFIRMED o ACCOUNT_DISABLED, 429 si limitado, 503 si caído, o 400 con entrada inválida.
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
			return ApiError.serviceUnavailable(
				'The authentication service is unavailable',
			);
		case 'validation_failed':
			return ApiError.badRequest(message || 'Invalid email or password');
	}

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
 * EN: Builds a login ApiError with its stable message.
 * ES: Construye un ApiError de login con su mensaje estable.
 * @param status EN: HTTP status for the response. / ES: Status HTTP de la respuesta.
 * @param code EN: Stable login error code. / ES: Código estable de error de login.
 * @returns EN: ApiError with the code message. / ES: ApiError con el mensaje del código.
 */
function loginError(status: number, code: LoginErrorCode): ApiError {
	return new ApiError(status, code, LOGIN_ERROR_MESSAGES[code]);
}

const LOGIN_ERROR_MESSAGES: Record<LoginErrorCode, string> = {
	INVALID_CREDENTIALS: 'Invalid email or password',
	EMAIL_NOT_CONFIRMED: 'Confirm your email before signing in',
	ACCOUNT_DISABLED: 'This account is disabled',
};
