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

/**
 * EN: Returns the current timestamp in ISO format.
 * ES: Devuelve la marca temporal actual en formato ISO.
 * @returns EN: ISO timestamp string / ES: cadena de marca temporal ISO.
 */
function stamp(): string {
	return new Date().toISOString();
}

/**
 * EN: Writes a prefixed line to stdout or stderr.
 * ES: Escribe una línea con prefijo en stdout o stderr.
 * @param stream EN: Target stream / ES: flujo de destino.
 * @param prefix EN: Log level prefix / ES: prefijo del nivel de log.
 * @param message EN: Message to write / ES: mensaje a escribir.
 * @returns EN: Nothing. / ES: Nada.
 */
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
