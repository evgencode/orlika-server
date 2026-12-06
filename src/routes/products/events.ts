import type { TSessionPayload } from '../../utils/auth/session.ts';
import type { ProductType } from '../../models/products.ts';
import type { SSERedisEvent } from '../../models/sse.ts';

export function productAddEvent(currentUser: TSessionPayload, product: ProductType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'productAdd',
      payload: product,
    },
    roles: ['waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function productEditEvent(
  currentUser: TSessionPayload,
  product: ProductType,
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'productEdit',
      payload: product,
    },
    roles: ['waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function productActivateEvent(
  currentUser: TSessionPayload,
  product: ProductType,
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'productActivation',
      payload: product,
    },
    roles: ['waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}

export function productDeletingEvent(currentUser: TSessionPayload, id: number): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'productDelete',
      payload: { id },
    },
    roles: ['waiter', 'kitchen', 'bar'],
    excludeUserId: currentUser.id,
  };
}
