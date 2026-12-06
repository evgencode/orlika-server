import type { TUser } from '../../models/user.ts';
import type { SSERedisEvent } from '../../models/sse.ts';
import type { TSessionPayload } from '../../utils/auth/session.ts';

export function userEditEvent(currentUser: TSessionPayload, user: TUser): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'userEdit',
      payload: user,
    },
    roles: ['waiter', 'bar', 'kitchen'],
    excludeUserId: currentUser.id,
  };
}

export function userActivationEvent(currentUser: TSessionPayload, user: TUser): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'userActivation',
      payload: user,
    },
    roles: ['waiter', 'bar', 'kitchen'],
    excludeUserId: currentUser.id,
  };
}

export function userDeleteEvent(currentUser: TSessionPayload, id: number): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'userDelete',
      payload: { id },
    },
    roles: ['waiter', 'bar', 'kitchen'],
    excludeUserId: currentUser.id,
  };
}
