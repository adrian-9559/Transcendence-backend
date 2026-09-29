import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { ApiError } from '../common/http/api-error';
import { sendOk } from '../common/http/respond';
import { pingSupabase } from '../supabase/supabase.client';

export interface HealthPayload {
	status: 'ok';
	supabase: 'connected';
	uptime: number;
}

/**
 * `GET /health` — vida de la API y conectividad con Supabase.
 * Responde 503 si Supabase no contesta, para que el balanceador pueda
 * sacar la instancia de rotación.
 */
export const healthRouter = Router();

healthRouter.get(
	'/',
	asyncHandler(async (_req, res) => {
		const connected = await pingSupabase();
		if (!connected)
			throw ApiError.serviceUnavailable('Supabase is unreachable');

		sendOk<HealthPayload>(res, {
			status: 'ok',
			supabase: 'connected',
			uptime: Math.round(process.uptime()),
		});
	}),
);
