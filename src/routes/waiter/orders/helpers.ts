import { getPlaceholders } from '../../../utils/db';

import type { TSessionPayload } from '../../../utils/auth/session.ts';
import type { PoolClient } from 'pg';
import type { OrderType } from '../../../models/orders.ts';

type CheckOrderUserPropsType = {
  orderIds: number[];
  currentUser: TSessionPayload;
  client: PoolClient;
};
export async function checkOrderUser({ currentUser, orderIds, client }: CheckOrderUserPropsType) {
  const currentUserId = currentUser?.id;
  const currentUserCompanyId = currentUser?.companyId;
  if (!orderIds.length || !currentUserId || !currentUserCompanyId) return false;

  const uniqueOrderIds = [...new Set(orderIds)];
  const checkOrderSql = `
    SELECT id, user_id, place_id, company_id
    FROM orders o
    WHERE o.id IN ${getPlaceholders({ rowCount: 1, colCount: uniqueOrderIds.length })}
  `;
  const checkOrder = await client.query<
    Pick<OrderType, 'id' | 'user_id' | 'place_id' | 'company_id'>
  >(checkOrderSql, uniqueOrderIds);

  if (checkOrder.rows.length !== uniqueOrderIds.length) return false;

  return checkOrder.rows.every(order => {
    if (order.place_id === null) {
      return order.company_id === currentUserCompanyId;
    }

    return currentUserId === order.user_id;
  });
}
