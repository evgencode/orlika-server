import type { TSessionPayload } from '../../utils/auth/session.ts';
import type { CategoryType } from '../../models/categories.ts';
import type { SSERedisEvent } from '../../models/sse.ts';

export function categoryAddEvent(
  currentUser: TSessionPayload,
  category: CategoryType,
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'categoryAdd',
      payload: category,
    },
    roles: ['waiter', 'bar', 'kitchen'],
    // skip initiator of the Event
    excludeUserId: currentUser.id,
  };
}

export function categoryEditEvent(
  currentUser: TSessionPayload,
  category: CategoryType,
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'categoryEdit',
      payload: category,
    },
    roles: ['waiter', 'bar', 'kitchen'],
    // skip initiator of the Event
    excludeUserId: currentUser.id,
  };
}

export function categoryActivationEvent(
  currentUser: TSessionPayload,
  category: CategoryType,
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'categoryActivation',
      payload: category,
    },
    roles: ['waiter', 'bar', 'kitchen'],
    // skip initiator of the Event
    excludeUserId: currentUser.id,
  };
}

export function categoryDeletingEvent(currentUser: TSessionPayload, id: number): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'categoryDelete',
      payload: { id },
    },
    roles: ['waiter', 'bar', 'kitchen'],
    // skip initiator of the Event
    excludeUserId: currentUser.id,
  };
}
