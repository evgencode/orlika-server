import type { ZoneType } from '../../models/zones.ts';
import type { SSERedisEvent } from '../../models/sse.ts';
import type { TSessionPayload } from '../../utils/auth/session.ts';

export function zoneAddEvent(currentUser: TSessionPayload, zone: ZoneType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'zoneAdd',
      payload: zone,
    },
    roles: ['waiter'],
    excludeUserId: currentUser.id,
  };
}

export function zoneActivationEvent(currentUser: TSessionPayload, zone: ZoneType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'zoneActivation',
      payload: zone,
    },
    roles: ['waiter'],
    excludeUserId: currentUser.id,
  };
}

export function zoneEditEvent(currentUser: TSessionPayload, zone: ZoneType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'zoneEdit',
      payload: zone,
    },
    roles: ['waiter'],
    excludeUserId: currentUser.id,
  };
}

export function zoneDeleteEvent(currentUser: TSessionPayload, zone: ZoneType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'zoneDelete',
      payload: zone,
    },
    roles: ['waiter'],
    excludeUserId: currentUser.id,
  };
}
