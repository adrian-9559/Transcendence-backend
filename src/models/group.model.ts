import { z } from 'zod';
import type { User } from './user.model';

/**
 * Grupos de chat (tabla `groups` + `group_members`). Sin roles: todos
 * los miembros pueden añadir y quitar; el grupo se borra solo cuando
 * se queda vacío. No hace falta ser amigos entre sí para compartir
 * grupo, solo coincidir en él.
 */
export interface ChatGroup {
	id: string;
	name: string;
	members: User[];
	createdAt: string;
}

export interface GroupListResponse {
	groups: ChatGroup[];
}

/** Body de `POST /api/groups`: nombre y a quién invitar. */
export const createGroupSchema = z
	.object({
		name: z
			.string({ error: 'Name is required' })
			.trim()
			.min(1, 'Name must not be empty')
			.max(50, 'Name is too long (max 50 characters)'),
		memberIds: z
			.array(z.string().uuid('memberIds must contain valid UUIDs'))
			.min(1, 'Invite at least one member')
			.max(50, 'Too many members (max 50)'),
	})
	.strict();

export type CreateGroupRequest = z.infer<typeof createGroupSchema>;

/** Body de `POST /api/groups/:groupId/members`: a quién añadir. */
export const addMemberSchema = z
	.object({
		userId: z.string().uuid('userId must be a valid UUID'),
	})
	.strict();

export type AddMemberRequest = z.infer<typeof addMemberSchema>;

/** Parámetro `:groupId` de las rutas de un grupo concreto. */
export const groupIdParamSchema = z.object({
	groupId: z.string().uuid('groupId must be a valid UUID'),
});

export interface RemoveMemberResponse {
	removed: true;
}
