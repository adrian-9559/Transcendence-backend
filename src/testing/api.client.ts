import type { Server } from 'node:http';
import type { Express } from 'express';
import supertest from 'supertest';
import type { ApiErrorPayload } from '../common/http/api-error';
import type { ApiSuccess } from '../common/http/respond';

export type ApiEnvelope<T> = ApiSuccess<T> | ApiErrorPayload;

/**
 * Respuesta de supertest con el cuerpo ya tipado como la envoltura de
 * nuestra API. Evita que `res.body` se trate como `any` en cada test.
 */
export interface ApiResponse<T = unknown> {
	status: number;
	body: ApiEnvelope<T>;
	headers: Record<string, string>;
	text: string;
}

/** Petición encadenable y awaitable, con los verbos que usamos. */
export interface ApiCall extends PromiseLike<ApiResponse> {
	send(body?: unknown): ApiCall;
	attach(
		field: string,
		file: Buffer,
		options?: string | { filename?: string; contentType?: string },
	): ApiCall;
	set(field: string, value: string): ApiCall;
	set(headers: Record<string, string>): ApiCall;
	header(field: string, value: string): ApiCall;
	timeout(ms: number): ApiCall;
}

export interface ApiClient {
	get(url: string): ApiCall;
	post(url: string): ApiCall;
	put(url: string): ApiCall;
	patch(url: string): ApiCall;
	delete(url: string): ApiCall;
}

/**
 * EN: Builds a test client over supertest returning the typed envelope.
 * ES: Construye un cliente de tests sobre supertest que devuelve la envoltura tipada.
 * @param app EN: Express app or server under test. / ES: App o servidor Express bajo prueba.
 * @returns EN: Typed HTTP client. / ES: Cliente HTTP tipado.
 */
export function api(app: Express | Server): ApiClient {
	/**
	 * EN: Wraps a supertest request as a typed awaitable API call.
	 * ES: Envuelve una petición de supertest como llamada tipada awaitable.
	 * @param test EN: Supertest request under construction. / ES: Petición de supertest en construcción.
	 * @returns EN: Awaitable typed API call. / ES: Llamada tipada awaitable a la API.
	 */
	const wrap = (test: supertest.Test): ApiCall => test as unknown as ApiCall;
	return {
		/**
		 * EN: Sends a GET request to the given path.
		 * ES: Envía una petición GET a la ruta indicada.
		 * @param url EN: Request path. / ES: Ruta de la petición.
		 * @returns EN: Awaitable API call. / ES: Llamada awaitable a la API.
		 */
		get: (url) => wrap(supertest(app).get(url)),
		/**
		 * EN: Sends a POST request to the given path.
		 * ES: Envía una petición POST a la ruta indicada.
		 * @param url EN: Request path. / ES: Ruta de la petición.
		 * @returns EN: Awaitable API call. / ES: Llamada awaitable a la API.
		 */
		post: (url) => wrap(supertest(app).post(url)),
		/**
		 * EN: Sends a PUT request to the given path.
		 * ES: Envía una petición PUT a la ruta indicada.
		 * @param url EN: Request path. / ES: Ruta de la petición.
		 * @returns EN: Awaitable API call. / ES: Llamada awaitable a la API.
		 */
		put: (url) => wrap(supertest(app).put(url)),
		/**
		 * EN: Sends a PATCH request to the given path.
		 * ES: Envía una petición PATCH a la ruta indicada.
		 * @param url EN: Request path. / ES: Ruta de la petición.
		 * @returns EN: Awaitable API call. / ES: Llamada awaitable a la API.
		 */
		patch: (url) => wrap(supertest(app).patch(url)),
		/**
		 * EN: Sends a DELETE request to the given path.
		 * ES: Envía una petición DELETE a la ruta indicada.
		 * @param url EN: Request path. / ES: Ruta de la petición.
		 * @returns EN: Awaitable API call. / ES: Llamada awaitable a la API.
		 */
		delete: (url) => wrap(supertest(app).delete(url)),
	};
}

/**
 * EN: Reads the data of a successful response, failing the test on error.
 * ES: Lee el `data` de una respuesta exitosa; falla el test si llegó un error.
 * @param res EN: Typed API response. / ES: Respuesta tipada de la API.
 * @returns EN: Response payload data. / ES: Datos de la respuesta.
 */
export function data<T = unknown>(res: ApiResponse): T {
	if (!res.body.success) {
		throw new Error(
			`Expected success but got ${res.status}: ${JSON.stringify(res.body.error)}`,
		);
	}
	return res.body.data as T;
}

/**
 * EN: Reads the error of a failed response, failing the test on success.
 * ES: Lee el `error` de una respuesta fallida; falla el test si llegó éxito.
 * @param res EN: Typed API response. / ES: Respuesta tipada de la API.
 * @returns EN: API error payload. / ES: Error de la API.
 */
export function apiError(res: ApiResponse): ApiErrorPayload['error'] {
	if (res.body.success) {
		throw new Error(`Expected an error but got ${res.status} with success`);
	}
	return res.body.error;
}
