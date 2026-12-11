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

/**
 * EN: Sends a success envelope with the given status.
 * ES: Envía un sobre de éxito con el estado indicado.
 * @param res EN: Express response / ES: respuesta de Express.
 * @param data EN: Payload sent as data / ES: contenido enviado como data.
 * @param status EN: HTTP status, 200 by default / ES: estado HTTP, 200 por defecto.
 * @returns EN: Nothing. / ES: Nada.
 */
export function sendOk<T>(res: Response, data: T, status = 200): void {
	res
		.status(status)
		.json({ success: true, data, error: null } satisfies ApiSuccess<T>);
}
