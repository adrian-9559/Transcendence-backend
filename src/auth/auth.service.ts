import type {
	Session as SupabaseSession,
	User as SupabaseUser,
} from '@supabase/supabase-js';
import { ApiError } from '../common/http/api-error';
import { logger } from '../common/logger';
import {
	sessionSchema,
	userSchema,
	type LoginRequest,
	type LoginResponse,
	type Session,
	type User,
} from '../models';
import { getSupabaseClient } from '../supabase/supabase.client';

/**
 * `POST /api/auth/login` — autentica email + contraseña contra Supabase
 * Auth y devuelve la sesión (access + refresh token) junto al usuario.
 *
 * Regla de seguridad: nunca se filtra si el email existe. Todo fallo de
 * credenciales responde el mismo 401 genérico; el código real de Supabase
 * solo va al log del servidor.
 */
export async function login(credentials: LoginRequest): Promise<LoginResponse> {
	const supabase = getSupabaseClient();
	const { data, error } = await supabase.auth.signInWithPassword({
		email: credentials.email,
		password: credentials.password,
	});

	if (error) throw mapAuthError(error);
	if (!data.user || !data.session) {
		throw ApiError.internal('Supabase returned an incomplete login response');
	}

	return {
		user: toPublicUser(data.user),
		session: toSession(data.session),
	};
}

/**
 * `GET /api/auth/me` — resuelve el usuario del access token Bearer.
 * `getUser(token)` valida contra el servidor de Auth (no solo el JWT),
 * así que un token caducado o revocado se rechaza aquí.
 */
export async function getCurrentUser(accessToken: string): Promise<User> {
	const supabase = getSupabaseClient();
	const { data, error } = await supabase.auth.getUser(accessToken);
	if (error || !data.user)
		throw ApiError.unauthorized('Invalid or expired token');
	return toPublicUser(data.user);
}

/**
 * Mapea el usuario de Supabase al modelo público y lo valida con su
 * esquema: si algún día Supabase cambia una forma, falla aquí y no se
 * cuela un objeto raro por la API.
 */
export function toPublicUser(user: SupabaseUser): User {
	return userSchema.parse({
		id: user.id,
		email: user.email ?? '',
		createdAt: user.created_at,
		lastSignInAt: user.last_sign_in_at ?? null,
	});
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
 * Traduce los errores de Supabase Auth a nuestro formato. Todo lo que no
 * distinguimos de forma segura colapsa en 401 genérico.
 */
export function mapAuthError(error: {
	code?: string;
	status?: number;
}): ApiError {
	const { code, status } = error;
	logger.warn(
		`Login rejected by Supabase (code=${code ?? 'unknown'}, status=${status ?? '-'})`,
	);

	switch (code) {
		case 'invalid_credentials':
			return ApiError.unauthorized('Invalid credentials');
		case 'email_not_confirmed':
			return ApiError.forbidden('Confirm your email before signing in');
		case 'user_not_found':
		case 'email_exists':
			// Mismo 401 que una contraseña mala: no revelamos qué emails existen.
			return ApiError.unauthorized('Invalid credentials');
		case 'too_many_requests':
			return ApiError.tooManyRequests('Too many attempts. Try again later');
		default:
			if (status === 429) {
				return ApiError.tooManyRequests('Too many attempts. Try again later');
			}
			if (status && status >= 500) {
				return ApiError.serviceUnavailable(
					'The authentication service is unavailable',
				);
			}
			return ApiError.unauthorized('Invalid credentials');
	}
}
