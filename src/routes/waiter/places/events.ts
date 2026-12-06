import type { TSessionPayload } from '../../../utils/auth/session.ts';
import type { PlaceType } from '../../../models/places.ts';
import type { SSERedisEvent } from '../../../models/sse.ts';

export function placeAssignedEvent(currentUser: TSessionPayload, place: PlaceType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'placeAssigned',
      payload: place,
    },
    roles: ['waiter'],
    // skip initiator of the Event
    excludeUserId: currentUser.id,
  };
}

export function placeFreeUpEvent(currentUser: TSessionPayload, id: number): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'placeFreeUp',
      payload: { id },
    },
    roles: ['waiter'],
    // skip initiator of the Event
    excludeUserId: currentUser.id,
  };
}

export function placeAddEvent(currentUser: TSessionPayload, place: PlaceType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'placeAdd',
      payload: place,
    },
    roles: ['waiter'],
    excludeUserId: currentUser.id,
  };
}

export function placeActivationEvent(
  currentUser: TSessionPayload,
  place: PlaceType,
): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'placeActivation',
      payload: place,
    },
    roles: ['waiter'],
    excludeUserId: currentUser.id,
  };
}

export function placeEditEvent(currentUser: TSessionPayload, place: PlaceType): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'placeEdit',
      payload: place,
    },
    roles: ['waiter'],
    excludeUserId: currentUser.id,
  };
}

export function placeDeleteEvent(currentUser: TSessionPayload, id: number): SSERedisEvent {
  return {
    companyId: currentUser.companyId,
    event: {
      type: 'placeDelete',
      payload: { id },
    },
    roles: ['waiter'],
    // skip initiator of the Event
    excludeUserId: currentUser.id,
  };
}
