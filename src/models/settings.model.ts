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
	// Color solo del avatar: no toca `theme` (la interfaz completa).
	// Reutiliza la paleta sin ser un tema.
	color: themeSchema,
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
 * campo: el avatar, si viene, debe venir completo (`shape` + `eyes` +
 * `color`), porque Supabase sustituye el objeto anidado en vez de
 * fusionarlo. `level` no se acepta del cliente: solo lo sube el
 * servidor (el `strict()` lo rechaza con 400).
 */
export const updateSettingsSchema = z
	.object({
		theme: themeSchema.optional(),
		avatar: avatarSchema.optional(),
	})
	.strict()
	.refine(
		/**
		 * EN: Requires at least one setting in the request body.
		 * ES: Exige al menos un ajuste en el cuerpo de la petición.
		 * @param v EN: Candidate body. / ES: Cuerpo candidato.
		 * @returns EN: True when theme or avatar is present. / ES: Verdadero cuando hay tema o avatar.
		 */
		(v) => v.theme !== undefined || v.avatar !== undefined,
		{
			message: 'At least one setting must be provided',
		},
	);

export type UpdateSettingsRequest = z.infer<typeof updateSettingsSchema>;
