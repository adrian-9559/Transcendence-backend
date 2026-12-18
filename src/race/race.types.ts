import { z } from 'zod';

/**
 * Carrera multijugador (RACE): mensajes del WebSocket `/api/race` y
 * tipos compartidos entre el árbitro (`race.rooms`) y la pasarela.
 */

/** Códigos de error del frame servidor `{t:"error",code}`. */
export type RaceErrorCode =
	| 'bad-frame'
	| 'unauthorized'
	| 'invalid-code'
	| 'room-not-found'
	| 'room-full'
	| 'already-in-room'
	| 'not-in-room'
	| 'rival-left'
	| 'server-error';

/**
 * Motivo de fin de carrera: absoluto, el mismo para los dos jugadores.
 * El resultado (`win`/`lose`/`draw`) sí es relativo a cada receptor.
 */
export type RaceEndReason =
	| 'rival-crashed-you-landed'
	| 'landed-well'
	| 'both-crashed'
	| 'disconnect'
	| 'timeout';

/** Resultado de un jugador en el frame `ended`, relativo al receptor. */
export type RaceResult = 'win' | 'lose' | 'draw';

/** Payload de `progress`: se relaya al rival tal cual como `rival`. */
export interface RaceProgress {
	landings: number;
	x: number;
	y: number;
	state: string;
}

/**
 * Identidad invitada efímera: sin cuenta. El cliente genera un id
 * por pestaña (sessionStorage) y un nombre visible; el servidor lo
 * usa tal cual como id de jugador con prefijo `guest:` para que
 * jamás colisione con un id de Supabase. No persiste nada: la sala
 * vive en memoria y muere con la conexión.
 */
export const raceGuestIdentitySchema = z
	.object({
		id: z
			.string()
			.min(8)
			.max(64)
			.regex(/^[A-Za-z0-9_-]+$/, 'guest id must be [A-Za-z0-9_-]'),
		name: z.string().min(1).max(24),
	})
	.strict();

export type RaceGuestIdentity = z.infer<typeof raceGuestIdentitySchema>;

/**
 * Frame de auth: primera y obligatoria tras conectar. Se aceptan las
 * dos grafías —`{t:"auth"}` (coherente con el resto del protocolo de
 * RACE) y `{type:"auth"}` (idéntica a la del chat)— para que el
 * cliente web pueda usar cualquiera de las dos. Con `token` (cuenta,
 * validado contra Supabase) o con `guest` (sin cuenta, efímero).
 */
export const raceAuthFrameSchema = z.union([
	z
		.object({ t: z.literal('auth'), token: z.string().min(1).max(8192) })
		.strict(),
	z
		.object({ type: z.literal('auth'), token: z.string().min(1).max(8192) })
		.strict(),
	z
		.object({ t: z.literal('auth'), guest: raceGuestIdentitySchema })
		.strict(),
	z
		.object({ type: z.literal('auth'), guest: raceGuestIdentitySchema })
		.strict(),
]);

/** Frame `create`: crea una sala y espera en el lobby con su código. */
export const raceCreateFrameSchema = z
	.object({ t: z.literal('create') })
	.strict();

/**
 * Frame `join`: entra en la sala `code`. La validación del formato
 * (6 alfanuméricos) la hace el árbitro para responder `invalid-code`.
 */
export const raceJoinFrameSchema = z
	.object({ t: z.literal('join'), code: z.string().max(64) })
	.strict();

/** Frame `queue`: entra en la cola aleatoria de emparejamiento. */
export const raceQueueFrameSchema = z
	.object({ t: z.literal('queue') })
	.strict();

/** Frame `progress`: posición y progreso del emisor, para el rival. */
export const raceProgressFrameSchema = z
	.object({
		t: z.literal('progress'),
		landings: z.number().int().min(0).max(10_000),
		// Coordenadas finitas y acotadas: 1e999 no cuela como posición.
		x: z.number().finite().min(-1_000_000).max(1_000_000),
		y: z.number().finite().min(-1_000_000).max(1_000_000),
		state: z.string().max(64),
		/** Motor encendido ahora (la turbina rival se despliega). */
		thrust: z.boolean().optional(),
		/** Inclinación de la nave en grados (espejo en el rival). */
		angle: z.number().finite().min(-10_000).max(10_000).optional(),
	})
	.strict();

/** Frame `landed`: buen aterrizaje; el servidor lo cuenta. */
export const raceLandedFrameSchema = z
	.object({ t: z.literal('landed') })
	.strict();

/** Frame `crash`: la nave explota; el árbitro decide el final. */
export const raceCrashFrameSchema = z
	.object({ t: z.literal('crash') })
	.strict();

/** Frame `ping`: sondeo de vida del cliente. */
export const racePingFrameSchema = z.object({ t: z.literal('ping') }).strict();

/** Frame `spectate`: ver una carrera en curso sin ocupar plaza. */
export const raceSpectateFrameSchema = z
	.object({ t: z.literal('spectate'), code: z.string().min(1).max(16) })
	.strict();

/** Frame `ready`: mi Unity ya cargó y vuela; el servidor espera a ambos. */
export const raceReadyFrameSchema = z.object({ t: z.literal('ready') }).strict();

/** Frame `leave`: salida explícita de plaza/cola/espectación. */
export const raceLeaveFrameSchema = z.object({ t: z.literal('leave') }).strict();

/** Frame `rematch`: jugar otra vez con el mismo rival recién terminado. */
export const raceRematchFrameSchema = z
	.object({ t: z.literal('rematch') })
	.strict();

/** Unión de todos los frames que acepta el servidor tras el auth. */
export const raceClientFrameSchema = z.discriminatedUnion('t', [
	raceCreateFrameSchema,
	raceJoinFrameSchema,
	raceQueueFrameSchema,
	raceSpectateFrameSchema,
	raceProgressFrameSchema,
	raceLandedFrameSchema,
	raceCrashFrameSchema,
	raceReadyFrameSchema,
	raceLeaveFrameSchema,
	raceRematchFrameSchema,
	racePingFrameSchema,
]);

export type RaceAuthFrame = z.infer<typeof raceAuthFrameSchema>;
export type RaceClientFrame = z.infer<typeof raceClientFrameSchema>;
export type RaceProgressFrame = z.infer<typeof raceProgressFrameSchema>;

/** Respuesta de `GET /api/race/token`: el token ya validado. */
export interface RaceTokenResponse {
	token: string;
}

/** Frame servidor `created`: sala creada, el creador espera en lobby. */
export interface RaceCreatedFrame {
	t: 'created';
	code: string;
}

/**
 * Jugador tal como viaja en `joined`/`start`: id, nombre visible y
 * si juega sin cuenta. El nombre de un piloto registrado lo resuelve
 * la web desde la sesión; el del invitado viene en su auth.
 */
export interface RacePlayerInfo {
	id: string;
	name: string;
	guest: boolean;
	/** Avatar del piloto con cuenta (invitado: null). */
	avatarUrl?: string | null;
}

/** Frame servidor `joined`: alguien entró; `opponent` es el otro jugador. */
export interface RaceJoinedFrame {
	t: 'joined';
	code: string;
	opponent: RacePlayerInfo;
}

/** Frame servidor `queued`: el jugador está en la cola aleatoria. */
export interface RaceQueuedFrame {
	t: 'queued';
}

/** Frame servidor `start`: la carrera arranca con `seed` compartida. */
export interface RaceStartFrame {
	t: 'start';
	/** Código de la sala (para compartirlo/espectar desde la parrilla). */
	code: string;
	seed: number;
	you: RacePlayerInfo;
	opponent: RacePlayerInfo;
}

/** Frame servidor `go`: ambos listos (o timeout de preparación); a volar. */
export interface RaceGoFrame {
	t: 'go';
}

/** Frame servidor `rematch-offer`: tu ex rival quiere revancha ya. */
export interface RaceRematchOfferFrame {
	t: 'rematch-offer';
	/** Quien propone, visto como tu rival. */
	opponent: RacePlayerInfo;
}

/** Frame servidor `queue-status`: presencia para el menú de aleatorio. */
export interface RaceQueueStatusFrame {
	t: 'queue-status';
	/** Jugadores esperando en la cola aleatoria ahora mismo. */
	waiting: number;
	/** Jugadores distintos con socket abierto (cuenta o invitado). */
	online: number;
}

/** Frame servidor `rival`: progreso del oponente (relaya de `progress`). */
export interface RaceRivalFrame {
	t: 'rival';
	landings: number;
	x: number;
	y: number;
	state: string;
	/** Emisor del progreso (espectadores reciben a los dos pilotos). */
	playerId?: string;
	/** Motor encendido ahora: la turbina de la nave rival se despliega. */
	thrust?: boolean;
	/** Inclinación de la nave rival en grados. */
	angle?: number;
}

/** Un nivel de logro desbloqueado por la carrera, tal como viaja al cliente. */
export interface RaceUnlockFrame {
	code: string;
	tier: number;
	title: string;
}

/** Frame servidor `ended`: fin de carrera, resultado relativo. */
export interface RaceEndedFrame {
	t: 'ended';
	result: RaceResult;
	reason: RaceEndReason;
	/** Logros desbloqueados con esta carrera (solo cuentas reales). */
	unlocked?: RaceUnlockFrame[];
}

/** Frame servidor `error`: error de protocolo o de sala. */
export interface RaceErrorFrame {
	t: 'error';
	code: RaceErrorCode;
}

/** Frame servidor `pong`: respuesta al `ping` del cliente. */
export interface RacePongFrame {
	t: 'pong';
}

/** Unión de todos los frames que emite el servidor. */
export type RaceServerFrame =
	| RaceCreatedFrame
	| RaceJoinedFrame
	| RaceQueuedFrame
	| RaceStartFrame
	| RaceGoFrame
	| RaceRematchOfferFrame
	| RaceRivalFrame
	| RaceEndedFrame
	| RaceErrorFrame
	| RacePongFrame
	| RaceQueueStatusFrame;
