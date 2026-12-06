export type OrderItemStatusType = 'new' | 'in_progress' | 'ready' | 'cancel' | 'done';

export type OrderItemType = {
  id: number;
  order_id: number;
  user_id: number;
  product_id: number;
  price: number;
  assignee_id: number | null;
  status_id: number;
  created_dt: string;
  in_progress_dt: string;
  ready_dt: string | null;
  done_dt: string | null;
  cancel_dt: string | null;
  cancel_reason: string | null;
  status: OrderItemStatusType;
  // Название статуса на языке ответа; проставляется хуком локализации, см. i18n/statuses.ts
  status_name?: string;
  category_id: number;
  company_id: number;
  product_name: string;
  place_id: number | null;
  place_name: string;
};

export type AddOrderItemsRequestType = {
  orderId: number;
  orderItems: OrderItemType[];
};
