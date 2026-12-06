import type { OrderType } from '../../../models/orders.ts';
import type { TSessionPayload } from '../../../utils/auth/session.ts';
import type { SSERedisEvent } from '../../../models/sse.ts';
import type { OrderItemType } from '../../../models/orderItems.ts';

export function orderAddEvent(currentUser: TSessionPayload, order: OrderType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'orderAdd',
      payload: order,
    },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function orderCompleteEvent(currentUser: TSessionPayload, order: OrderType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'orderComplete',
      payload: order,
    },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function orderPrecheckEvent(currentUser: TSessionPayload, order: OrderType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'orderPrecheck',
      payload: order,
    },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function orderCancelEvent(currentUser: TSessionPayload, order: OrderType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'orderCancel',
      payload: order,
    },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function orderItemsAddEvent(
  currentUser: TSessionPayload,
  orderItems: OrderItemType[],
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'orderItemsAdd',
      payload: { orderItems },
    },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function orderAddNote(currentUser: TSessionPayload, order: OrderType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'orderAddNote',
      payload: order,
    },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function orderItemsStatusEvent(
  currentUser: TSessionPayload,
  orderItem: OrderItemType,
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'orderItemsStatus',
      payload: orderItem,
    },
    roles: ['admin', 'waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}
