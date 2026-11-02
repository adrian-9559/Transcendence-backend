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
 * Cliente de tests sobre supertest que devuelve la envoltura tipada.
 * `await api(app).post('/api/auth/login').send(body)` responde
 * `ApiResponse<T>`, con `data(res)` y `apiError(res)` para leer cada
 * mitad sin castear a mano.
 */
export function api(app: Express | Server): ApiClient {
	const wrap = (test: supertest.Test): ApiCall => test as unknown as ApiCall;
	return {
		get: (url) => wrap(supertest(app).get(url)),
		post: (url) => wrap(supertest(app).post(url)),
		put: (url) => wrap(supertest(app).put(url)),
		patch: (url) => wrap(supertest(app).patch(url)),
		delete: (url) => wrap(supertest(app).delete(url)),
	};
}

/** `data` de una respuesta exitosa; falla el test si llegó un error. */
export function data<T = unknown>(res: ApiResponse): T {
	if (!res.body.success) {
		throw new Error(
			`Expected success but got ${res.status}: ${JSON.stringify(res.body.error)}`,
		);
	}
	return res.body.data as T;
}

/** `error` de una respuesta fallida; falla el test si llegó éxito. */
export function apiError(res: ApiResponse): ApiErrorPayload['error'] {
	if (res.body.success) {
		throw new Error(`Expected an error but got ${res.status} with success`);
	}
	return res.body.error;
}
