import type { Response } from 'express';

/**
 * Sobre único de respuesta de la API: o `success: true` con `data`, o
 * `success: false` con `error`. El cliente siempre lee las mismas tres
 * claves, nunca un 200 con cuerpo vacío ni un error plano de Express.
 */
export interface ApiSuccess<T> {
	success: true;
	data: T;
	error: null;
}

export function sendOk<T>(res: Response, data: T, status = 200): void {
	res
		.status(status)
		.json({ success: true, data, error: null } satisfies ApiSuccess<T>);
}
