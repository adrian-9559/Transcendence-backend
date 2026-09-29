import type { NextFunction, Request, RequestHandler, Response } from 'express';

type AsyncRequestHandler = (
	req: Request,
	res: Response,
	next: NextFunction,
) => unknown;

/**
 * Express no captura rechazos de handlers `async`: sin esto, un `await`
 * fallido tumba el proceso en vez de llegar al errorHandler. Encadena el
 * handler en una promesa para absorber tanto los throws síncronos como
 * las promesas rechazadas. El valor que devuelve el handler se ignora:
 * la respuesta se escribe con `sendOk` o se lanza un `ApiError`.
 */
export function asyncHandler(handler: AsyncRequestHandler): RequestHandler {
	return (req, res, next) => {
		void Promise.resolve()
			.then(() => handler(req, res, next))
			.catch(next);
	};
}
