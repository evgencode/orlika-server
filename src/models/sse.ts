import type { OrderType } from './orders.ts';
import type { CategoryType } from './categories.ts';
import type { ProductType } from './products.ts';
import type { ZoneType } from './zones.ts';
import type { PlaceType } from './places.ts';
import type { TUser, TUserRole } from './user.ts';
import type { OrderItemType } from './orderItems.ts';

type SSEEventPlaces =
  | { type: 'placeAssigned'; payload: PlaceType }
  | { type: 'placeFreeUp'; payload: { id: number } }
  | { type: 'placeAdd'; payload: PlaceType }
  | { type: 'placeActivation'; payload: PlaceType }
  | { type: 'placeEdit'; payload: PlaceType }
  | { type: 'placeDelete'; payload: { id: number } };

type SSEEventZones =
  | { type: 'zoneAdd'; payload: ZoneType }
  | { type: 'zoneActivation'; payload: ZoneType }
  | { type: 'zoneEdit'; payload: ZoneType }
  | { type: 'zoneDelete'; payload: ZoneType };

type SSEEventProducts =
  | { type: 'productAdd'; payload: ProductType }
  | { type: 'productEdit'; payload: ProductType }
  | { type: 'productActivation'; payload: ProductType }
  | { type: 'productDelete'; payload: { id: number } };

type SSEEventCategories =
  | { type: 'categoryAdd'; payload: CategoryType }
  | { type: 'categoryEdit'; payload: CategoryType }
  | {
      type: 'categoryActivation';
      payload: CategoryType;
    }
  | { type: 'categoryDelete'; payload: { id: number } };

type SSEEventOrders =
  | { type: 'orderComplete'; payload: OrderType }
  | { type: 'orderPrecheck'; payload: OrderType }
  | { type: 'orderCancel'; payload: OrderType }
  | { type: 'orderAdd'; payload: OrderType }
  | { type: 'orderAddNote'; payload: OrderType }
  | {
      type: 'orderItemsAdd';
      payload: { orderItems: OrderItemType[] };
    }
  | { type: 'orderItemsStatus'; payload: OrderItemType };

type SSEEventUsers =
  | { type: 'userDelete'; payload: { id: number } }
  | { type: 'userActivation'; payload: { id: number } }
  | { type: 'userEdit'; payload: TUser };

export type SSEEvent =
  | SSEEventPlaces
  | SSEEventZones
  | SSEEventProducts
  | SSEEventCategories
  | SSEEventOrders
  | SSEEventUsers;

export type SSERedisEvent = {
  companyId: number;
  event: SSEEvent;
  roles?: TUserRole[];
  excludeUserId?: number;
};
