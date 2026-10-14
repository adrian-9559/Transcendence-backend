import { z } from 'zod';

/**
 * Ajustes del usuario: color de tema y avatar. Se guardan en
 * `user_metadata` de Supabase Auth (tabla `auth.users`: es base de
 * datos de verdad, no solo localStorage) y viajan dentro del `User`,
 * así que el login los devuelve sin peticiones extra.
 *
 * Los identificadores son EXACTAMENTE los del frontend
 * (`src/data/themes.ts` → `ThemeId`, `src/data/eye.ts` → `EyeShape` /
 * `EyeLook`): si allí se añade un valor, hay que añadirlo aquí también.
 * "Reducción de movimiento" (`ll.motion`) se excluye a propósito: vive
 * solo en el frontend.
 */
export const themeSchema = z.enum([
	'cyan',
	'magenta',
	'lime',
	'amber',
	'crimson',
	'violet',
	'acid',
	'mono',
]);

export type Theme = z.infer<typeof themeSchema>;

export const avatarShapeSchema = z.enum([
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
]);

export const avatarEyesSchema = z.enum([
	'Slant',
	'Dots',
	'Squares',
	'Almonds',
	'Rings',
	'Hearts',
	'Sparkles',
	'Stars',
	'Diamonds',
]);

export const avatarSchema = z.object({
	shape: avatarShapeSchema,
	eyes: avatarEyesSchema,
});

export type Avatar = z.infer<typeof avatarSchema>;

/**
 * Lo que devuelven `GET` y `PATCH /api/auth/settings`. Nulos en cuentas
 * anteriores a los ajustes: el frontend cae a sus valores locales
 * (cyan / Cube / Slant).
 */
export interface UserSettings {
	theme: Theme | null;
	avatar: Avatar | null;
}

/**
 * Body de `PATCH /api/auth/settings`. Todo opcional pero al menos un
 * campo: el avatar, si viene, debe venir completo (`shape` + `eyes`),
 * porque Supabase sustituye el objeto anidado en vez de fusionarlo.
 */
export const updateSettingsSchema = z
	.object({
		theme: themeSchema.optional(),
		avatar: avatarSchema.optional(),
	})
	.strict()
	.refine((v) => v.theme !== undefined || v.avatar !== undefined, {
		message: 'At least one setting must be provided',
	});

export type UpdateSettingsRequest = z.infer<typeof updateSettingsSchema>;
