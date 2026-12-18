import { Router } from 'express';
import { ApiError } from '../common/http/api-error';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import {
	currentUser,
	parseBearerToken,
	requireAuth,
} from '../common/middleware/require-auth';
import {
	accountLookupRequestSchema,
	googleCodeExchangeRequestSchema,
	googleLoginRequestSchema,
	loginRequestSchema,
	logoutRequestSchema,
	passwordRecoverRequestSchema,
	passwordResetRequestSchema,
	registerRequestSchema,
	updateProfileSchema,
	updateSettingsSchema,
	type AccountLookupResponse,
	type DeleteAccountResponse,
	type GoogleLoginResponse,
	type GoogleOAuthUrlResponse,
	type PasswordRecoverResponse,
	type PasswordResetResponse,
	type LoginResponse,
	type LogoutResponse,
	type RegisterResponse,
	type UpdateProfileResponse,
	type User,
	type UserSettings,
} from '../models';
import {
	deleteAccount,
	getGoogleOAuthUrl,
	getSettings,
	login,
	loginWithGoogle,
	loginWithGoogleCode,
	logout,
	lookupAccount,
	register,
	requestPasswordRecovery,
	resetPassword,
	updateProfile,
	updateSettings,
} from './auth.service';

export const authRouter = Router();

/**
 * Límite de `POST /api/auth/lookup`: como mucho `LOOKUP_LIMIT`
 * consultas por minuto en total (no por IP: las peticiones llegan
 * desde el servidor del frontend, así que la IP es siempre la suya, y
 * una cabecera con la IP del usuario se puede inventar). Basta para que
 * nadie pruebe miles de correos seguidos; quien lo intente se lleva un
 * 429 y la gente normal, que mira una vez por login, no lo nota.
 */
const LOOKUP_LIMIT = 60;
const LOOKUP_WINDOW_MS = 60_000;
let lookupWindowStart = 0;
let lookupCount = 0;

/**
 * EN: Counts one lookup and reports whether it is over the per-minute limit.
 * ES: Cuenta una consulta y dice si se pasa del límite por minuto.
 * @param now EN: Current time in ms. / ES: Hora actual en ms.
 * @returns EN: True when the request must be rejected. / ES: True si hay que rechazarla.
 */
function lookupOverLimit(now: number): boolean {
	if (now - lookupWindowStart >= LOOKUP_WINDOW_MS) {
		lookupWindowStart = now;
		lookupCount = 0;
	}
	lookupCount += 1;
	return lookupCount > LOOKUP_LIMIT;
}

/**
 * EN: Resets the lookup limit (tests only).
 * ES: Reinicia el límite de consultas (solo para tests).
 * @returns EN: Nothing. / ES: Nada.
 */
export function resetLookupLimit(): void {
	lookupWindowStart = 0;
	lookupCount = 0;
}

/**
 * `POST /api/auth/lookup`
 * Body: `{ identifier }` (correo o nombre de usuario). Responde 200 con
 * `{ exists }`: el login lo usa para pedir la contraseña o abrir el
 * alta. 429 si se pasa del límite, 503 si el proveedor no responde.
 */
authRouter.post(
	'/lookup',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/lookup telling whether the account exists.
		 * ES: Gestiona POST /api/auth/lookup diciendo si la cuenta existe.
		 * @param req EN: Express request carrying the identifier. / ES: Petición Express con el identificador.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const input = parseOrThrow(accountLookupRequestSchema, req.body);
			if (lookupOverLimit(Date.now())) {
				throw ApiError.tooManyRequests(
					'Too many attempts, wait a minute and try again',
				);
			}
			sendOk<AccountLookupResponse>(res, await lookupAccount(input));
		},
	),
);

/**
 * `POST /api/auth/login`
 * Body: `{ email, password }`. Responde 200 con `{ user, session }`,
 * 400 si el cuerpo no valida y 401 si las credenciales no cuadran.
 */
authRouter.post(
	'/login',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/login by validating the body and returning user and session.
		 * ES: Gestiona POST /api/auth/login validando el cuerpo y devolviendo usuario y sesión.
		 * @param req EN: Express request carrying login credentials. / ES: Petición Express con las credenciales de login.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const credentials = parseOrThrow(loginRequestSchema, req.body);
			sendOk<LoginResponse>(res, await login(credentials));
		},
	),
);

/**
 * `POST /api/auth/register`
 * Body: `{ email, password, name }`. Responde 201 con
 * `{ user, session, emailConfirmationRequired }`: si el proyecto exige
 * confirmar el email, `session` es null y el cliente debe mostrar el
 * aviso en lugar de dar la sesión por hecha. 409 si el email ya existe.
 */
authRouter.post(
	'/register',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/register by validating the body and returning user and session.
		 * ES: Gestiona POST /api/auth/register validando el cuerpo y devolviendo usuario y sesión.
		 * @param req EN: Express request carrying register data. / ES: Petición Express con los datos de registro.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const input = parseOrThrow(registerRequestSchema, req.body);
			sendOk<RegisterResponse>(res, await register(input), 201);
		},
	),
);

/**
 * `POST /api/auth/google`
 * Body: `{ idToken }` (de Google Identity Services) y opcional
 * `{ name }` para la primera entrada. Responde 200 con
 * `{ user, session }`, igual que el login. 401 si el token de Google
 * no vale, 503 si el proveedor no está activado en Supabase.
 */
authRouter.post(
	'/google',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/google by exchanging a Google idToken for a session.
		 * ES: Gestiona POST /api/auth/google canjeando un idToken de Google por una sesión.
		 * @param req EN: Express request carrying the Google idToken. / ES: Petición Express con el idToken de Google.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const input = parseOrThrow(googleLoginRequestSchema, req.body);
			sendOk<GoogleLoginResponse>(res, await loginWithGoogle(input));
		},
	),
);

/**
 * `POST /api/auth/google/exchange`
 * Body: `{ code, redirectUri }` del flujo redirect (sin popup). El
 * backend canjea el `code` de Google por un `idToken` con el client
 * secret y sigue el mismo camino que `POST /api/auth/google`.
 * Responde 200 con `{ user, session }`; 400 si el `redirectUri` no es
 * nuestro callback en un origen permitido, 401 si Google rechaza el
 * `code` (caducado o ya canjeado), 503 si faltan las variables de
 * Google en el servidor.
 */
authRouter.post(
	'/google/exchange',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/google/exchange by redeeming a Google authorization code for a session.
		 * ES: Gestiona POST /api/auth/google/exchange canjeando un code de Google por una sesión.
		 * @param req EN: Express request carrying the code and redirect URI. / ES: Petición Express con el code y el redirect URI.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const input = parseOrThrow(googleCodeExchangeRequestSchema, req.body);
			sendOk<GoogleLoginResponse>(res, await loginWithGoogleCode(input));
		},
	),
);

/**
 * `GET /api/auth/google/url?redirectTo=<url>`
 * URL de consentimiento de Google para el flujo redirect clásico.
 * Responde 200 con `{ url }`; el frontend redirige allí y Supabase
 * devuelve al `redirectTo` con la sesión.
 */
authRouter.get(
	'/google/url',
	asyncHandler(
		/**
		 * EN: Handles GET /api/auth/google/url by building the Google consent URL.
		 * ES: Gestiona GET /api/auth/google/url construyendo la URL de consentimiento de Google.
		 * @param req EN: Express request carrying the optional redirectTo. / ES: Petición Express con el redirectTo opcional.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const redirectTo =
				typeof req.query.redirectTo === 'string' && req.query.redirectTo
					? req.query.redirectTo
					: undefined;
			sendOk<GoogleOAuthUrlResponse>(res, await getGoogleOAuthUrl(redirectTo));
		},
	),
);

/**
 * `POST /api/auth/password/recover`
 * Body: `{ email }` (+ opcional `redirectTo`, que debe estar en las
 * Redirect URLs de Supabase). Responde siempre 200 con
 * `{ sent: true }`, exista o no la cuenta: revelar qué correos están
 * registrados permitiría enumerarlas. 429 con rate limit, 503 si el
 * proveedor no responde.
 */
authRouter.post(
	'/password/recover',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/password/recover by requesting the recovery email.
		 * ES: Gestiona POST /api/auth/password/recover pidiendo el email de recuperación.
		 * @param req EN: Express request carrying the recovery email. / ES: Petición Express con el correo de recuperación.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const input = parseOrThrow(passwordRecoverRequestSchema, req.body);
			sendOk<PasswordRecoverResponse>(
				res,
				await requestPasswordRecovery(input),
			);
		},
	),
);

/**
 * `POST /api/auth/password/reset`
 * Body: `{ token, newPassword }`, donde `token` es el `access_token`
 * del fragmento del enlace de recuperación y `newPassword` sigue la
 * misma política que el registro. Responde 200 con `{ reset: true }`
 * y revoca además todas las demás sesiones del usuario. 401 si el
 * token no vale o caducó.
 */
authRouter.post(
	'/password/reset',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/password/reset by setting the new password from the token.
		 * ES: Gestiona POST /api/auth/password/reset fijando la contraseña nueva desde el token.
		 * @param req EN: Express request carrying token and new password. / ES: Petición Express con token y contraseña nueva.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const input = parseOrThrow(passwordResetRequestSchema, req.body);
			sendOk<PasswordResetResponse>(res, await resetPassword(input));
		},
	),
);

/**
 * `POST /api/auth/logout`
 * Cabecera `Authorization: Bearer <token>` obligatoria. Body opcional:
 * `{ scope: "global" | "local" }` (defecto `"local"`). Responde 200 con
 * `{ loggedOut: true, scope }` y 401 si el token no vale.
 *
 * No pasa por `requireAuth` a propósito: el propio endpoint de logout de
 * Supabase ya valida el token, y así se ahorra una llamada de ida y
 * vuelta por cada cierre de sesión.
 */
authRouter.post(
	'/logout',
	asyncHandler(
		/**
		 * EN: Handles POST /api/auth/logout by revoking the bearer session.
		 * ES: Gestiona POST /api/auth/logout revocando la sesión del portador.
		 * @param req EN: Express request carrying the bearer token and scope. / ES: Petición Express con el token portador y el scope.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const { scope } = parseOrThrow(logoutRequestSchema, req.body ?? {});
			sendOk<LogoutResponse>(res, await logout(token, scope));
		},
	),
);

/**
 * `GET /api/auth/me` — perfil del portador del token. Sirve para que el
 * cliente valide su access token al arrancar la sesión. Incluye los
 * ajustes guardados (`theme`, `avatar`), así que el login ya deja la
 * configuración lista sin peticiones extra.
 */
authRouter.get(
	'/me',
	requireAuth(),
	/**
	 * EN: Handles GET /api/auth/me by returning the validated bearer user.
	 * ES: Gestiona GET /api/auth/me devolviendo el usuario portador ya validado.
	 * @param _req EN: Express request already validated by requireAuth. / ES: Petición Express ya validada por requireAuth.
	 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
	 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
	 */
	(_req, res) => {
		sendOk<User>(res, currentUser(res));
	},
);

/**
 * `GET /api/auth/settings` — ajustes guardados del portador del token.
 * Reutiliza el usuario ya validado por `requireAuth`: cero llamadas
 * extra al proveedor. Nulos en cuentas anteriores a los ajustes.
 */
authRouter.get(
	'/settings',
	requireAuth(),
	/**
	 * EN: Handles GET /api/auth/settings by returning the validated user settings.
	 * ES: Gestiona GET /api/auth/settings devolviendo los ajustes del usuario ya validado.
	 * @param _req EN: Express request already validated by requireAuth. / ES: Petición Express ya validada por requireAuth.
	 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
	 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
	 */
	(_req, res) => {
		sendOk<UserSettings>(res, getSettings(currentUser(res)));
	},
);

/**
 * `PATCH /api/auth/settings` — guarda theme y/o avatar en el
 * `user_metadata` del propio usuario (solo los campos enviados, al
 * menos uno). El token autoriza la operación: nadie toca ajustes
 * ajenos. Responde 200 con los ajustes actualizados.
 *
 * No pasa por `requireAuth` a propósito: `updateUser` ya valida el
 * token contra el proveedor, como en el logout.
 */
authRouter.patch(
	'/settings',
	asyncHandler(
		/**
		 * EN: Handles PATCH /api/auth/settings by saving theme and/or avatar for the token owner.
		 * ES: Gestiona PATCH /api/auth/settings guardando tema y/o avatar del dueño del token.
		 * @param req EN: Express request carrying the bearer token and settings. / ES: Petición Express con el token y los ajustes.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const input = parseOrThrow(updateSettingsSchema, req.body ?? {});
			sendOk<UserSettings>(res, await updateSettings(token, input));
		},
	),
);

/**
 * `PATCH /api/auth/profile` — cambia el nombre visible y/o el correo
 * del portador del token. Responde 200 con el usuario final y si el
 * correo nuevo quedó pendiente de confirmación. 400 si el cuerpo no
 * valida, 409 si el correo es de otra cuenta.
 */
authRouter.patch(
	'/profile',
	asyncHandler(
		/**
		 * EN: Handles PATCH /api/auth/profile by updating name and/or email of the token owner.
		 * ES: Gestiona PATCH /api/auth/profile actualizando nombre y/o correo del dueño del token.
		 * @param req EN: Express request carrying the bearer token and profile data. / ES: Petición Express con el token y datos del perfil.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (req, res) => {
			const token = parseBearerToken(req);
			const input = parseOrThrow(updateProfileSchema, req.body ?? {});
			sendOk<UpdateProfileResponse>(res, await updateProfile(token, input));
		},
	),
);

/**
 * `DELETE /api/auth/account` — borra la cuenta del portador del token.
 * Sin body: el usuario se identifica por su propio token, ya validado
 * por `requireAuth`. Responde 200 con `{ deleted: true, userId }`,
 * también si la cuenta ya no existía (idempotente).
 *
 * Es irreversible y además invalida todas las sesiones, así que el
 * cliente debe descartar sus tokens igual que en el logout. Requiere
 * `SUPABASE_SERVICE_ROLE_KEY` en el servidor; sin ella responde 500.
 */
authRouter.delete(
	'/account',
	requireAuth(),
	asyncHandler(
		/**
		 * EN: Handles DELETE /api/auth/account by deleting the validated bearer account.
		 * ES: Gestiona DELETE /api/auth/account borrando la cuenta del portador ya validado.
		 * @param _req EN: Express request already validated by requireAuth. / ES: Petición Express ya validada por requireAuth.
		 * @param res EN: Express response used to send the result. / ES: Respuesta Express usada para enviar el resultado.
		 * @returns EN: Nothing; the result is sent through the response. / ES: Nada; el resultado se envía por la respuesta.
		 */
		async (_req, res) => {
			const { id } = currentUser(res);
			sendOk<DeleteAccountResponse>(res, await deleteAccount(id));
		},
	),
);
