import type { TSessionPayload } from '../auth/session.ts';
import type { PoolClient } from 'pg';
import type { PlaceType } from '../../models/places.ts';

type PropsType = {
  placeId: number;
  currentUser: TSessionPayload;
  client: PoolClient;
};
export const checkUserPlace = async ({ placeId, currentUser, client }: PropsType) => {
  const checkPlaceResult = await client.query<PlaceType>(
    'SELECT id, company_id FROM places WHERE id = $1',
    [placeId],
  );
  const checkPlace = checkPlaceResult.rows?.[0];
  // если пытается выполнить действие со столом чужой компании
  return !(
    checkPlace &&
    currentUser.role === 'waiter' &&
    checkPlace.company_id !== currentUser?.companyId
  );
};
