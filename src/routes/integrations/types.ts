import type { OrderType } from '../../models/orders.ts';
import type { OrderItemType } from '../../models/orderItems.ts';

export type WebhookEventType = 'order.done' | 'order.cancel';

export type WebhookBodyFormatType = 'standard' | 'custom';

export type IntegrationOrderType = Pick<
  OrderType,
  'id' | 'status' | 'status_name' | 'cancel_reason'
> & {
  uid: string;
  user_name: string;
  place_name: string;
  created_dt: string;
  in_progress_dt: string | null;
  done_dt: string | null;
  cancel_dt: string | null;
  pricing: {
    subtotal: number;
    discount: number;
    total: number;
  };
};

export type IntegrationOrderItemType = Pick<
  OrderItemType,
  | 'id'
  | 'order_id'
  | 'price'
  | 'status'
  | 'created_dt'
  | 'in_progress_dt'
  | 'ready_dt'
  | 'done_dt'
  | 'cancel_dt'
  | 'cancel_reason'
> & {
  name: string;
  status_name: string;
};

export type WebhookTemplateContext = {
  event: WebhookEventType;
  order: IntegrationOrderType;
  items: IntegrationOrderItemType[];
};

export type WebhookIntegrationType = {
  id?: number;
  name: string;
  events: WebhookEventType[];
  url: string;
  has_token: boolean;
  body_format: WebhookBodyFormatType;
  custom_template: string | null;
  is_active?: boolean;
};

export type WebhookIntegrationFormType = {
  name: string;
  event_order_done: boolean;
  event_order_cancel: boolean;
  url: string;
  token: string;
  hasStoredToken: boolean;
  body_format: WebhookBodyFormatType;
  custom_template: string;
};

export type WebhookTestResultType = {
  success: boolean;
  http_status?: number;
  response_body?: string;
  error?: string;
  request_headers?: Record<string, string>;
  request_body?: string;
};
