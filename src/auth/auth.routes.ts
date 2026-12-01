import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import {
	currentUser,
	parseBearerToken,
	requireAuth,
} from '../common/middleware/require-auth';
import {
	googleLoginRequestSchema,
	loginRequestSchema,
	logoutRequestSchema,
	passwordRecoverRequestSchema,
	passwordResetRequestSchema,
	registerRequestSchema,
	updateProfileSchema,
	updateSettingsSchema,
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
	logout,
	register,
	requestPasswordRecovery,
	resetPassword,
	updateProfile,
	updateSettings,
} from './auth.service';

export const authRouter = Router();

/**
 * `POST /api/auth/login`
 * Body: `{ email, password }`. Responde 200 con `{ user, session }`,
 * 400 si el cuerpo no valida y 401 si las credenciales no cuadran.
 */
authRouter.post(
	'/login',
	asyncHandler(async (req, res) => {
		const credentials = parseOrThrow(loginRequestSchema, req.body);
		sendOk<LoginResponse>(res, await login(credentials));
	}),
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
	asyncHandler(async (req, res) => {
		const input = parseOrThrow(registerRequestSchema, req.body);
		sendOk<RegisterResponse>(res, await register(input), 201);
	}),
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
	asyncHandler(async (req, res) => {
		const input = parseOrThrow(googleLoginRequestSchema, req.body);
		sendOk<GoogleLoginResponse>(res, await loginWithGoogle(input));
	}),
);

/**
 * `GET /api/auth/google/url?redirectTo=<url>`
 * URL de consentimiento de Google para el flujo redirect clásico.
 * Responde 200 con `{ url }`; el frontend redirige allí y Supabase
 * devuelve al `redirectTo` con la sesión.
 */
authRouter.get(
	'/google/url',
	asyncHandler(async (req, res) => {
		const redirectTo =
			typeof req.query.redirectTo === 'string' && req.query.redirectTo
				? req.query.redirectTo
				: undefined;
		sendOk<GoogleOAuthUrlResponse>(res, await getGoogleOAuthUrl(redirectTo));
	}),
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
	asyncHandler(async (req, res) => {
		const input = parseOrThrow(passwordRecoverRequestSchema, req.body);
		sendOk<PasswordRecoverResponse>(
			res,
			await requestPasswordRecovery(input),
		);
	}),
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
	asyncHandler(async (req, res) => {
		const input = parseOrThrow(passwordResetRequestSchema, req.body);
		sendOk<PasswordResetResponse>(res, await resetPassword(input));
	}),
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
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const { scope } = parseOrThrow(logoutRequestSchema, req.body ?? {});
		sendOk<LogoutResponse>(res, await logout(token, scope));
	}),
);

/**
 * `GET /api/auth/me` — perfil del portador del token. Sirve para que el
 * cliente valide su access token al arrancar la sesión. Incluye los
 * ajustes guardados (`theme`, `avatar`), así que el login ya deja la
 * configuración lista sin peticiones extra.
 */
authRouter.get('/me', requireAuth(), (_req, res) => {
	sendOk<User>(res, currentUser(res));
});

/**
 * `GET /api/auth/settings` — ajustes guardados del portador del token.
 * Reutiliza el usuario ya validado por `requireAuth`: cero llamadas
 * extra al proveedor. Nulos en cuentas anteriores a los ajustes.
 */
authRouter.get('/settings', requireAuth(), (_req, res) => {
	sendOk<UserSettings>(res, getSettings(currentUser(res)));
});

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
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const input = parseOrThrow(updateSettingsSchema, req.body ?? {});
		sendOk<UserSettings>(res, await updateSettings(token, input));
	}),
);

/**
 * `PATCH /api/auth/profile` — cambia el nombre visible y/o el correo
 * del portador del token. Responde 200 con el usuario final y si el
 * correo nuevo quedó pendiente de confirmación. 400 si el cuerpo no
 * valida, 409 si el correo es de otra cuenta.
 */
authRouter.patch(
	'/profile',
	asyncHandler(async (req, res) => {
		const token = parseBearerToken(req);
		const input = parseOrThrow(updateProfileSchema, req.body ?? {});
		sendOk<UpdateProfileResponse>(res, await updateProfile(token, input));
	}),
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
	asyncHandler(async (_req, res) => {
		const { id } = currentUser(res);
		sendOk<DeleteAccountResponse>(res, await deleteAccount(id));
	}),
);
