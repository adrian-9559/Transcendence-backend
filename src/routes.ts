import { Router } from 'express';
import { achievementsRouter } from './achievements/achievements.routes';
import { authRouter } from './auth/auth.routes';
import { avatarsRouter } from './avatars/avatars.routes';
import { chatRouter } from './chat/chat.routes';
import { friendsRouter } from './friends/friends.routes';
import { groupsRouter } from './groups/groups.routes';
import { leaderboardRouter } from './leaderboard/leaderboard.routes';
import { matchesRouter } from './matches/matches.routes';
import { raceRouter } from './race/race.routes';
import { usersRouter } from './users/users.routes';

/**
 * Router de la API. Todo lo nuevo cuelga de aquí con su prefijo
 * (`/api/auth`, `/api/users`, ...). Lo que no cuelga de `/api` queda
 * fuera del contrato versionado, como `/health`.
 */
export const apiRouter = Router();

apiRouter.use('/auth', authRouter);
apiRouter.use('/auth/avatar', avatarsRouter);
apiRouter.use('/friends', friendsRouter);
apiRouter.use('/chat', chatRouter);
apiRouter.use('/users', usersRouter);
apiRouter.use('/groups', groupsRouter);
apiRouter.use('/achievements', achievementsRouter);
apiRouter.use('/matches', matchesRouter);
apiRouter.use('/race', raceRouter);
apiRouter.use('/leaderboard', leaderboardRouter);
