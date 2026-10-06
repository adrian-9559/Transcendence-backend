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
	loginRequestSchema,
	logoutRequestSchema,
	registerRequestSchema,
	type LoginResponse,
	type LogoutResponse,
	type RegisterResponse,
	type User,
} from '../models';
import { login, logout, register } from './auth.service';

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
 * cliente valide su access token al arrancar la sesión.
 */
authRouter.get('/me', requireAuth(), (_req, res) => {
	sendOk<User>(res, currentUser(res));
});
