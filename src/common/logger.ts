/**
 * Logger mínimo con la misma forma que usaba `Logger` de NestJS
 * (log/warn/error) para no perder los mensajes ya esperados en el
 * arranque. Escribe en stderr/stdout con timestamp ISO.
 */
export interface Logger {
	log(message: string): void;
	warn(message: string): void;
	error(message: string): void;
}

function stamp(): string {
	return new Date().toISOString();
}

function write(stream: 'out' | 'err', prefix: string, message: string): void {
	const line = `[${stamp()}] ${prefix} ${message}\n`;
	if (stream === 'err') process.stderr.write(line);
	else process.stdout.write(line);
}

export const logger: Logger = {
	log: (message) => write('out', 'INFO ', message),
	warn: (message) => write('err', 'WARN ', message),
	error: (message) => write('err', 'ERROR', message),
};
