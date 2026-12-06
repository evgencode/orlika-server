import type { TDataResponse } from '../utils/response';

export type OrderStatusType = 'new' | 'in_progress' | 'precheck' | 'done' | 'cancel';

/**  Счет / Заказ */
export type OrderType = {
  id: number;
  // официант, который обслужил столик
  user_id: number;
  // ID статуса заказа reference - order_status.id
  status_id: number;
  // статус заказа order_status.status — машинный код, контракт API
  status: OrderStatusType;
  // Человекочитаемое название статуса на языке ответа. Собирается из словаря
  // (status.<code>), в SQL его нет. Клиенту лучше рисовать статус по `status`.
  status_name: string;
  // скидка в сумме (не проценты)
  discount: number | null;
  // стол заказа
  place_id: number | null;
  // компания
  company_id: number;
  // дата создания в базе
  created_dt: number;
  // время взятия в работу
  in_progress_dt: number;
  // время завершения
  done_dt: number | null;
  // время отмены
  cancel_dt: number | null;
  // причина отмены
  cancel_reason: string | null;
  // примечание
  note: string | null;
  // порядковый номер заказа на столе
  order_number: number;
  // uid заказа
  order_uid: string;
};

/** Строка админского списка заказов: к заказу добавлена сумма позиций из orders.amount */
export type OrderRowType = OrderType & { amount: number; place_name: string | null };

export type AddOrderRequestType = Pick<OrderType, 'place_id'>;

export interface IFilterItem {
  field: string;
  operator:
    | 'contains'
    | 'doesNotContain'
    | 'equals'
    | 'doesNotEqual'
    | 'startsWith'
    | 'endsWith'
    | '='
    | '!='
    | '>'
    | '>='
    | '<'
    | '<='
    | 'is'
    | 'not'
    | 'after'
    | 'onOrAfter'
    | 'before'
    | 'onOrBefore'
    | 'isEmpty'
    | 'isNotEmpty'
    | 'isAnyOf'
    | (string & {});
  // isAnyOf присылает массив, isEmpty/isNotEmpty приходят вообще без значения
  value?: string | number | boolean | Array<string | number> | null;
}

export interface IOrdersQuery {
  page?: string;
  pageSize?: string;
  sort?: string; // "field:asc" или "field:desc"
  // Клиент шлет фильтры JSON-строкой: URLSearchParams не умеет сериализовать объекты
  filters?: string | IFilterItem[];
}

export type TOrdersResponse = TDataResponse<{
  orders: OrderRowType[];
  total: number; // Добавляем поле
}>;
