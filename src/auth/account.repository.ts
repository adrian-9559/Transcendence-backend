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
 * EN: Deletes all public-table rows owned by a pilot before retrying Auth deletion.
 * ES: Borra las filas del piloto en las tablas públicas antes de reintentar el borrado en Auth.
 * @param db EN: Open database handle with service_role scope. / ES: Manejador de base de datos abierto con alcance service_role.
 * @param userId EN: Id of the user whose rows are removed. / ES: Id del usuario cuyas filas se eliminan.
 * @returns EN: Nothing. / ES: Nada.
 */
export async function deleteAllUserData(db: Db, userId: string): Promise<void> {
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
	await db
		.update(groups)
		.set({ createdBy: null })
		.where(eq(groups.createdBy, userId));
}
