import type { NextFunction, Request, RequestHandler, Response } from 'express';

type AsyncRequestHandler = (
	req: Request,
	res: Response,
	next: NextFunction,
) => unknown;

/**
 * EN: Wraps an async handler so rejections reach the error middleware.
 * ES: Envuelve un handler async para que los rechazos lleguen al middleware de errores.
 * @param handler EN: Async handler to wrap / ES: handler async a envolver.
 * @returns EN: Sync Express handler that forwards errors to next / ES: handler Express síncrono que reenvía errores a next.
 */
export function asyncHandler(handler: AsyncRequestHandler): RequestHandler {
	return (req, res, next) => {
		void Promise.resolve()
			.then(() => handler(req, res, next))
			.catch(next);
	};
}
