import { eq, or } from 'drizzle-orm';
import {
	achievementProgress,
	friendships,
	groupMembers,
	groups,
	matches,
	messages,
	profiles,
} from '../database/schema';
import type { Db } from '../database/client';

/**
 * Filas de un piloto en las tablas públicas, para el borrado de cuenta.
 *
 * Todas las FK hacia `auth.users` ya son `ON DELETE CASCADE` (o
 * `SET NULL` en `groups.created_by`), así que en teoría basta con borrar
 * el usuario en Supabase Auth. En la práctica GoTrue a veces responde
 * `Database error deleting user` cuando la cascada no llega a
 * resolverse, y el borrado entero se revuelve. Liberar aquí **las
 * mismas filas que borrará la cascada**, en el orden que piden las
 * referencias, deja el segundo intento sin nada que estorbar.
 *
 * Recibe el manejador `db` ya abierto por quien llama (rol
 * `service_role`, porque hay que tocar filas de otros pilotos: amigos,
 * mensajes recibidos, grupos creados).
 */
export async function deleteAllUserData(db: Db, userId: string): Promise<void> {
	// Primero lo que referencia a otras filas suyas, después lo suyo.
	await db
		.delete(achievementProgress)
		.where(eq(achievementProgress.userId, userId));
	await db.delete(matches).where(eq(matches.userId, userId));
	await db
		.delete(messages)
		.where(or(eq(messages.senderId, userId), eq(messages.recipientId, userId)));
	await db.delete(groupMembers).where(eq(groupMembers.userId, userId));
	await db
		.delete(friendships)
		.where(
			or(
				eq(friendships.requesterId, userId),
				eq(friendships.addresseeId, userId),
			),
		);
	await db.delete(profiles).where(eq(profiles.userId, userId));
	// Los grupos no se borran: el creador pasa a ser nadie, igual que
	// haría el `ON DELETE SET NULL` de la FK.
	await db
		.update(groups)
		.set({ createdBy: null })
		.where(eq(groups.createdBy, userId));
}
