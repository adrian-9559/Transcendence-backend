import { z } from 'zod';
import type { User } from './user.model';

/**
 * Amistades entre usuarios (tabla `friendships`). La fila es dirigida:
 * `requester` pidió, `addressee` recibe. Gemelo del CHECK de la tabla.
 */
export const friendshipStatusSchema = z.enum(['pending', 'accepted']);

export type FriendshipStatus = z.infer<typeof friendshipStatusSchema>;

export interface Friendship {
	status: FriendshipStatus;
	createdAt: string;
}

/** Body de `POST /api/friends`: el usuario al que enviar la solicitud. */
export const addFriendSchema = z
	.object({
		friendId: z.string().uuid('friendId must be a valid UUID'),
	})
	.strict();

export type AddFriendRequest = z.infer<typeof addFriendSchema>;

/** Parámetro `:userId` de las rutas con usuario objetivo. */
export const friendIdParamSchema = z.object({
	userId: z.string().uuid('userId must be a valid UUID'),
});

export interface FriendshipResponse {
	friendship: Friendship;
	friend: User;
}

export interface FriendsListResponse {
	friends: User[];
	incoming: User[];
	outgoing: User[];
}

export interface RemoveFriendResponse {
	removed: true;
}
