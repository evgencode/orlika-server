import type { OrderItemStatusType } from '../../models/orderItems.ts';
import type { OrderStatusType } from '../../models/orders.ts';

type Props = {
  status: OrderItemStatusType;
};

/**
 * Идентификаторы статусов заказа (таблица order_status).
 * new/in_progress/precheck — «открытые» заказы (стол занят, в выручку не идут),
 * done — завершён и оплачен, cancel — отменён.
 */
export const ORDER_STATUS: Record<OrderStatusType, number> = {
  new: 1,
  in_progress: 2,
  precheck: 5,
  done: 3,
  cancel: 4,
};

/** «Открытые» заказы, которые официант ещё ведёт (видны на столах). */
export const OPEN_ORDER_STATUS_IDS = [
  ORDER_STATUS.new,
  ORDER_STATUS.in_progress,
  ORDER_STATUS.precheck,
];

const mapOrderItemStatusToId: Record<OrderItemStatusType, number> = {
  new: 1,
  in_progress: 2,
  ready: 3,
  cancel: 4,
  done: 5,
};

export const mapOrderItemStatus = ({ status }: Props) => {
  return mapOrderItemStatusToId[status];
};

// for order_items
export const mapFieldByStatus: Record<number, string> = {
  1: 'created_dt',
  2: 'in_progress_dt',
  3: 'ready_dt',
  4: 'cancel_dt',
  5: 'done_dt',
};

export const getDtFieldByStatus = (statusId: number) => {
  return mapFieldByStatus[statusId] ? `, ${mapFieldByStatus[statusId]} = NOW()` : '';
};

export const getCancelReasonField = (cancelReason: string | null, num: number) => {
  return cancelReason ? `, cancel_reason = $${num}` : '';
};

export const getAssigneeField = (isKitchenUser: boolean, num: number) => {
  return isKitchenUser ? `, assignee_id=$${num}` : '';
};
