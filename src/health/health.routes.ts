import { Router } from 'express';
import { asyncHandler } from '../common/http/async-handler';
import { ApiError } from '../common/http/api-error';
import { sendOk } from '../common/http/respond';
import { pingSupabase } from '../supabase/supabase.client';

export interface LivenessPayload {
	status: 'ok';
	uptime: number;
}

export interface ReadinessPayload {
	status: 'ok';
	supabase: 'connected';
	uptime: number;
}

export const healthRouter = Router();

/**
 * `GET /health` — liveness: la app está viva. No consulta ninguna
 * dependencia, así que responde 200 aunque Supabase esté caído.
 * Es lo que vigila el health check de la plataforma (Render): con la versión anterior
 * (que devolvía 503 sin Supabase), una caída del proveedor provocaba
 * un ciclo de reinicios de instancias.
 */
healthRouter.get(
	'/',
	/**
	 * EN: Responds liveness without checking dependencies.
	 * ES: Responde liveness sin consultar dependencias.
	 * @param _req EN: Express request, ignored. / ES: Petición Express, ignorada.
	 * @param res EN: Express response sent with status 200. / ES: Respuesta Express enviada con estado 200.
	 * @returns EN: Nothing. / ES: Nada.
	 */
	(_req, res) => {
		sendOk<LivenessPayload>(res, {
			status: 'ok',
			uptime: Math.round(process.uptime()),
		});
	},
);

/**
 * `GET /health/ready` — readiness: vida de la API más conectividad con
 * Supabase. Responde 503 si Supabase no contesta. Útil para diagnóstico
 * y para un balanceador que quiera sacar la instancia de rotación, pero
 * no como health check de la plataforma.
 */
healthRouter.get(
	'/ready',
	asyncHandler(
		/**
		 * EN: Responds readiness after checking Supabase connectivity.
		 * ES: Responde readiness tras comprobar la conectividad con Supabase.
		 * @param _req EN: Express request, ignored. / ES: Petición Express, ignorada.
		 * @param res EN: Express response sent with status 200. / ES: Respuesta Express enviada con estado 200.
		 * @returns EN: Nothing. / ES: Nada.
		 */
		async (_req, res) => {
			const connected = await pingSupabase();
			if (!connected)
				throw ApiError.serviceUnavailable('Supabase is unreachable');

			sendOk<ReadinessPayload>(res, {
				status: 'ok',
				supabase: 'connected',
				uptime: Math.round(process.uptime()),
			});
		},
	),
);
