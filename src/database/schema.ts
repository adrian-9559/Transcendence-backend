import { relations, sql } from 'drizzle-orm';
import {
	boolean,
	check,
	foreignKey,
	index,
	integer,
	jsonb,
	numeric,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uuid,
} from 'drizzle-orm/pg-core';

/**
 * Esquema de las tablas del proyecto, en Drizzle.
 *
 * Es la fuente de verdad **para el código**: de aquí salen los tipos que
 * usan los repositorios y de aquí calcula `drizzle-kit` los cambios
 * pendientes. El DDL que se aplica de verdad está en `drizzle/` (ver
 * [docs/ORM.md](../../docs/ORM.md)).
 *
 * Dos decisiones que conviene no perder de vista:
 *
 * 1. **Las claves ajenas a `auth.users` no se declaran aquí.** `auth` es
 *    un schema del proveedor: si Drizzle lo conociera, intentaría crear
 *    o modificar la tabla real de usuarios de Supabase. Las FKs hacia
 *    él (`profiles_user_id_fkey`, `messages_sender_id_fkey`, ...) viven
 *    en la migración baseline y se mantienen a mano.
 *
 * 2. **Los CHECK se nombran explícitamente** con el mismo nombre que
 *    tienen en la base de datos real. Sin nombre, Postgres los
 *    autogenera (`messages_check`, `messages_check1`, ...) y el
 *    resultado depende del orden de creación: una BD nueva y la de
 *    producción acabarían con nombres distintos para lo mismo.
 */

/** Temas admitidos. Gemelo del CHECK `profiles_theme_check`. */
export const THEMES = [
	'cyan',
	'magenta',
	'lime',
	'amber',
	'crimson',
	'violet',
	'acid',
	'mono',
] as const;

/** Formas de avatar. Gemelo del CHECK `profiles_avatar_shape_check`. */
export const AVATAR_SHAPES = [
	'Circle',
	'Cube',
	'Pill',
	'Hexagon',
	'Hex flat',
	'Star',
	'Heart',
	'Flower',
	'Sun',
	'Diamond',
	'Egg',
	'Ghost',
] as const;

/** Ojos de avatar. Gemelo del CHECK `profiles_avatar_eyes_check`. */
export const AVATAR_EYES = [
	'Slant',
	'Dots',
	'Squares',
	'Almonds',
	'Rings',
	'Hearts',
	'Sparkles',
	'Stars',
	'Diamonds',
] as const;

/** Estados de una amistad. Gemelo del CHECK `friendships_status_check`. */
export const FRIENDSHIP_STATUSES = ['pending', 'accepted'] as const;

/**
 * EN: Defines a timestamptz created_at column defaulting to now.
 * ES: Define una columna created_at timestamptz con valor now por defecto.
 * @returns EN: Drizzle timestamp column / ES: columna timestamp de Drizzle.
 */
const createdAt = () =>
	timestamp('created_at', { withTimezone: true, mode: 'date' })
		.notNull()
		.defaultNow();

/**
 * EN: Builds a quoted literal list for a CHECK constraint.
 * ES: Construye una lista de literales entrecomillados para un CHECK.
 * @param values EN: Constant values to quote / ES: valores constantes a entrecomillar.
 * @returns EN: Comma-separated quoted literals / ES: literales entrecomillados separados por comas.
 */
const literalList = (values: readonly string[]): string =>
	values.map((value) => `'${value}'`).join(', ');

export const profiles = pgTable(
	'profiles',
	{
		userId: uuid('user_id').primaryKey(),
		// Nombre visible. Fuente gemela de `user_metadata.name` de Auth:
		// el servicio de perfil las mantiene juntas (ver Paso 1 del
		// plan de perfil). Null en cuentas que aún no lo fijan.
		name: text('name'),
		theme: text('theme'),
		avatarShape: text('avatar_shape'),
		avatarEyes: text('avatar_eyes'),
		// Color solo del avatar: no toca `theme` (la interfaz completa).
		avatarColor: text('avatar_color'),
		// Ruta del objeto en el bucket `avatars` (`<userId>/<uuid>.ext`).
		// La URL pública se construye al responder (ver `avatarPublicUrl`).
		avatarUrl: text('avatar_url'),
		// Nivel del piloto. Solo lo sube el servidor (p. ej. `recordMatch`
		// por umbrales de `totalScore`): el cliente nunca lo envía.
		level: integer('level').notNull().default(1),
		createdAt: createdAt(),
		updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		check(
			'profiles_name_check',
			sql`${t.name} is null or char_length(${t.name}) between 1 and 50`,
		),
		check('profiles_level_check', sql`${t.level} >= 1`),
		check(
			'profiles_theme_check',
			sql`${t.theme} is null or ${t.theme} in (${sql.raw(
				literalList(THEMES),
			)})`,
		),
		check(
			'profiles_avatar_shape_check',
			sql`${t.avatarShape} is null or ${t.avatarShape} in (${sql.raw(
				literalList(AVATAR_SHAPES),
			)})`,
		),
		check(
			'profiles_avatar_eyes_check',
			sql`${t.avatarEyes} is null or ${t.avatarEyes} in (${sql.raw(
				literalList(AVATAR_EYES),
			)})`,
		),
		// El color del avatar reutiliza la paleta de temas sin ser un tema.
		check(
			'profiles_avatar_color_check',
			sql`${t.avatarColor} is null or ${t.avatarColor} in (${sql.raw(
				literalList(THEMES),
			)})`,
		),
		// Forma y ojos van juntos: si llega uno, llega el otro.
		check(
			'profiles_check',
			sql`(${t.avatarShape} is null) = (${t.avatarEyes} is null)`,
		),
	],
);

export const friendships = pgTable(
	'friendships',
	{
		requesterId: uuid('requester_id').notNull(),
		addresseeId: uuid('addressee_id').notNull(),
		status: text('status').notNull().default('pending'),
		createdAt: createdAt(),
		updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({
			name: 'friendships_pkey',
			columns: [t.requesterId, t.addresseeId],
		}),
		check(
			'friendships_status_check',
			sql`${t.status} in (${sql.raw(literalList(FRIENDSHIP_STATUSES))})`,
		),
		check('friendships_check', sql`${t.requesterId} <> ${t.addresseeId}`),
	],
);

export const groups = pgTable(
	'groups',
	{
		id: uuid('id')
			.primaryKey()
			.default(sql`gen_random_uuid()`),
		name: text('name').notNull(),
		createdBy: uuid('created_by'),
		createdAt: createdAt(),
	},
	(t) => [
		check('groups_name_check', sql`char_length(${t.name}) between 1 and 50`),
	],
);

export const groupMembers = pgTable(
	'group_members',
	{
		groupId: uuid('group_id').notNull(),
		userId: uuid('user_id').notNull(),
		joinedAt: timestamp('joined_at', { withTimezone: true, mode: 'date' })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({
			name: 'group_members_pkey',
			columns: [t.groupId, t.userId],
		}),
		foreignKey({
			name: 'group_members_group_id_fkey',
			columns: [t.groupId],
			foreignColumns: [groups.id],
		}).onDelete('cascade'),
	],
);

export const messages = pgTable(
	'messages',
	{
		id: uuid('id')
			.primaryKey()
			.default(sql`gen_random_uuid()`),
		senderId: uuid('sender_id').notNull(),
		recipientId: uuid('recipient_id'),
		groupId: uuid('group_id'),
		body: text('body').notNull(),
		createdAt: createdAt(),
	},
	(t) => [
		check(
			'messages_body_check',
			sql`char_length(${t.body}) between 1 and 1000`,
		),
		check('messages_check', sql`${t.senderId} <> ${t.recipientId}`),
		// Un mensaje va a un destinatario o a un grupo, nunca a los dos
		// ni a ninguno.
		check(
			'messages_destination_check',
			sql`(${t.recipientId} is null) <> (${t.groupId} is null)`,
		),
		foreignKey({
			name: 'messages_group_id_fkey',
			columns: [t.groupId],
			foreignColumns: [groups.id],
		}).onDelete('cascade'),
		// Índice de conversación: el par ordenado (menor, mayor) más la
		// fecha. Es el que usa el historial 1:1.
		index('messages_conversation_idx').on(
			sql`least(${t.senderId}, ${t.recipientId})`,
			sql`greatest(${t.senderId}, ${t.recipientId})`,
			sql`${t.createdAt} desc`,
		),
		// Índice de grupo: historial de un grupo.
		index('messages_group_idx').on(t.groupId, sql`${t.createdAt} desc`),
	],
);

/** Ámbito de un logro. Gemelo del CHECK `achievements_scope_check`. */
export const ACHIEVEMENT_SCOPES = ['global', 'match'] as const;

/** Modo de partida de un logro `match`. Gemelo del CHECK `achievements_mode_check`. */
export const ACHIEVEMENT_MODES = ['landing', 'race'] as const;

export const achievements = pgTable(
	'achievements',
	{
		code: text('code').primaryKey(),
		title: text('title').notNull(),
		description: text('description').notNull(),
		tiers: jsonb('tiers').notNull(),
		unit: text('unit').notNull().default(''),
		scope: text('scope').notNull(),
		mode: text('mode'),
		metric: text('metric').notNull(),
		active: boolean('active').notNull().default(true),
		createdAt: createdAt(),
	},
	(t) => [
		check(
			'achievements_scope_check',
			sql`${t.scope} in (${sql.raw(literalList(ACHIEVEMENT_SCOPES))})`,
		),
		check(
			'achievements_mode_check',
			sql`${t.mode} is null or ${t.mode} in (${sql.raw(
				literalList(ACHIEVEMENT_MODES),
			)})`,
		),
		// Un logro global no filtra por modo: la mejor partida no existe.
		check(
			'achievements_global_mode_check',
			sql`${t.scope} <> 'global' or ${t.mode} is null`,
		),
	],
);

export const achievementProgress = pgTable(
	'achievement_progress',
	{
		userId: uuid('user_id').notNull(),
		code: text('code').notNull(),
		value: numeric('value').notNull().default('0'),
		updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' })
			.notNull()
			.defaultNow(),
	},
	(t) => [
		primaryKey({
			name: 'achievement_progress_pkey',
			columns: [t.userId, t.code],
		}),
		foreignKey({
			name: 'achievement_progress_code_fkey',
			columns: [t.code],
			foreignColumns: [achievements.code],
		}).onDelete('cascade'),
		// La FK hacia `auth.users` vive en la migración SQL, como las
		// demás: `auth` es del proveedor y Drizzle no debe gestionarlo.
	],
);

/** Partidas registradas por `POST /api/matches`. Una fila por llamada. */
export const MATCH_MODES = ['landing', 'race'] as const;
/** Cómo acabó la partida: aterrizaje, aterrizaje duro o explosión. */
export const MATCH_OUTCOMES = ['landed', 'hard', 'crash'] as const;

export const matches = pgTable(
	'matches',
	{
		id: uuid('id')
			.primaryKey()
			.default(sql`gen_random_uuid()`),
		userId: uuid('user_id').notNull(),
		mode: text('mode').notNull(),
		score: numeric('score').notNull().default('0'),
		maxSpeed: numeric('max_speed').notNull().default('0'),
		avgSpeed: numeric('avg_speed').notNull().default('0'),
		distance: numeric('distance').notNull().default('0'),
		terrainTons: numeric('terrain_tons').notNull().default('0'),
		asteroidsDestroyed: integer('asteroids_destroyed').notNull().default(0),
		playerHits: integer('player_hits').notNull().default(0),
		hitAllPlayers: boolean('hit_all_players').notNull().default(false),
		timeMs: numeric('time_ms').notNull().default('0'),
		// Combustible de la partida tal como lo mide el cliente. No
		// desbloquea ningún logro: se guarda para el leaderboard
		// (`GET /api/leaderboard?metric=fuel`).
		fuel: numeric('fuel').notNull().default('0'),
		// Cómo acabó: `landed`, `hard` o `crash`. Puede ser null: las
		// partidas de antes no lo tienen, y el juego no lo manda en el
		// POST, lo apunta la web después con
		// `PATCH /api/matches/:id/outcome`.
		outcome: text('outcome'),
		createdAt: createdAt(),
	},
	(t) => [
		check(
			'matches_mode_check',
			sql`${t.mode} in (${sql.raw(literalList(MATCH_MODES))})`,
		),
		check(
			'matches_outcome_check',
			sql`${t.outcome} is null or ${t.outcome} in (${sql.raw(literalList(MATCH_OUTCOMES))})`,
		),
		// La FK hacia `auth.users` vive en la migración SQL (ver arriba).
		// Índices del leaderboard: el agregado agrupa por piloto y el
		// filtro de periodo recorta por fecha.
		index('matches_user_id_idx').on(t.userId),
		index('matches_created_at_idx').on(t.createdAt),
	],
);

/** Relaciones que el backend usa para traer datos relacionados. */
export const groupsRelations = relations(groups, ({ many }) => ({
	members: many(groupMembers),
}));

export const groupMembersRelations = relations(groupMembers, ({ one }) => ({
	group: one(groups, {
		fields: [groupMembers.groupId],
		references: [groups.id],
	}),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
	group: one(groups, {
		fields: [messages.groupId],
		references: [groups.id],
	}),
}));

export const schema = {
	profiles,
	friendships,
	groups,
	groupMembers,
	messages,
	achievements,
	achievementProgress,
	matches,
};

/** Tipos de fila que devuelve el driver, ya con los nombres del
 * esquema (camelCase en TS, snake_case en la tabla). */
export type ProfileRow = typeof profiles.$inferSelect;
export type FriendshipRow = typeof friendships.$inferSelect;
export type GroupRow = typeof groups.$inferSelect;
export type GroupMemberRow = typeof groupMembers.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type AchievementRow = typeof achievements.$inferSelect;
export type AchievementProgressRow = typeof achievementProgress.$inferSelect;
export type MatchRow = typeof matches.$inferSelect;
