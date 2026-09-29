import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { sendOk } from '../common/http/respond';
import { parseOrThrow } from '../common/http/validate';
import { currentUser, requireAuth } from '../common/middleware/require-auth';
import { loginRequestSchema, type LoginResponse, type User } from '../models';
import { login } from './auth.service';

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
 * `GET /api/auth/me` — perfil del portador del token. Sirve para que el
 * cliente valide su access token al arrancar la sesión.
 */
authRouter.get('/me', requireAuth(), (_req, res) => {
	sendOk<User>(res, currentUser(res));
});
