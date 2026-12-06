import type { TDataResponse } from '../../utils/response';

/**
 * Query-параметры GET /api/dashboard/stats.
 * Даты в формате 'YYYY-MM-DD' (местные даты компании), границы включительно.
 * Либо переданы обе, либо ни одной (тогда берётся текущий день компании).
 */
export type TDashboardStatsQuery = {
  from?: string;
  to?: string;
};

/** Сводная статистика дашборда за период. */
export type TDashboardStats = {
  // фактические границы периода (включительно), 'YYYY-MM-DD'
  from: string;
  to: string;
  // IANA-таймзона компании, в которой считались границы суток
  timezone: string;
  // выручка по завершённым заказам: сумма завершённых позиций минус скидка
  revenue: number;
  // число завершённых заказов (order_status = done)
  ordersCompleted: number;
  // число отменённых заказов (order_status = cancel)
  ordersCancelled: number;
  // средний чек: revenue / ordersCompleted (0, если завершённых заказов нет)
  averageCheck: number;
  // доля отмен в процентах: cancelled / (completed + cancelled) * 100; null, если заказов не было
  cancellationRatePct: number | null;
  // сумма скидок (orders.discount) по завершённым заказам
  discounts: number;
};

export type TDashboardStatsResponse = TDataResponse<TDashboardStats>;

/**
 * Query-параметры GET /api/dashboard/workload/hours.
 * Дата в формате 'YYYY-MM-DD' (местная дата компании); без неё — текущий день.
 */
export type TDashboardWorkloadQuery = {
  date?: string;
};

/** Точка нагрузки за один час суток. */
export type TWorkloadHourPoint = {
  /** час местного времени компании, 0..23 */
  hour: number;
  /** число завершённых заказов, закрытых в этот час */
  orders: number;
  /** выручка заказов, закрытых в этот час (с учётом скидки) */
  revenue: number;
};

/** Нагрузка по часам за выбранный день. */
export type TDashboardWorkloadHours = {
  /** фактическая дата, 'YYYY-MM-DD' */
  date: string;
  /** IANA-таймзона компании, в которой считались границы суток и часы */
  timezone: string;
  /** всегда 24 точки: часы 0..23, пустые часы — с нулями */
  hours: TWorkloadHourPoint[];
};

export type TDashboardWorkloadHoursResponse = TDataResponse<TDashboardWorkloadHours>;

/**
 * Query-параметры GET /api/dashboard/workload/days.
 * Границы периода включительно, 'YYYY-MM-DD'; правила те же, что у /stats:
 * обе даты или ни одной (тогда текущий день), окно 1–31 день.
 */
export type TDashboardWorkloadDaysQuery = {
  from?: string;
  to?: string;
};

/** Точка нагрузки за один день. */
export type TWorkloadDayPoint = {
  /** местная дата компании, 'YYYY-MM-DD' */
  date: string;
  /** число завершённых заказов, закрытых в этот день */
  orders: number;
  /** выручка заказов, закрытых в этот день (с учётом скидки) */
  revenue: number;
};

/** Нагрузка по дням за выбранный период. */
export type TDashboardWorkloadDays = {
  /** фактические границы периода (включительно), 'YYYY-MM-DD' */
  from: string;
  to: string;
  /** IANA-таймзона компании, в которой считались границы суток */
  timezone: string;
  /** полный ряд по дням периода, дни без заказов — с нулями */
  days: TWorkloadDayPoint[];
};

export type TDashboardWorkloadDaysResponse = TDataResponse<TDashboardWorkloadDays>;

/**
 * Query-параметры разбивок за период (/by-place, /by-waiter, /dishes).
 * Правила те же, что у /stats: обе даты или ни одной (тогда текущий день),
 * границы включительно, окно 1–31 день.
 */
export type TDashboardBreakdownQuery = {
  from?: string;
  to?: string;
};

/** Query-параметры /dishes: период + опциональный limit строк. */
export type TDashboardDishesQuery = TDashboardBreakdownQuery & {
  limit?: string;
};

/** Строка разбивки по столу. */
export type TPlaceRow = {
  placeId: number | null;
  placeName: string | null;
  zoneName: string | null;
  ordersCount: number;
  revenue: number;
  avgCheck: number;
};

/** Строка разбивки по официанту. */
export type TWaiterRow = {
  userId: number | null;
  name: string | null;
  ordersCount: number;
  revenue: number;
  avgCheck: number;
};

/** Строка по блюду. */
export type TDishRow = {
  productId: number | null;
  productName: string;
  categoryId: number | null;
  categoryName: string | null;
  area: string | null;
  qty: number;
  revenue: number;
};

/** Общая обёртка разбивки за период. */
export type TDashboardBreakdown<Row> = {
  /** фактические границы периода (включительно), 'YYYY-MM-DD' */
  from: string;
  to: string;
  /** IANA-таймзона компании, в которой считались границы суток */
  timezone: string;
  rows: Row[];
};

export type TDashboardByPlaceResponse = TDataResponse<TDashboardBreakdown<TPlaceRow>>;
export type TDashboardByWaiterResponse = TDataResponse<TDashboardBreakdown<TWaiterRow>>;
export type TDashboardDishesResponse = TDataResponse<TDashboardBreakdown<TDishRow>>;

/** Сводка по приготовлению (new→done) и задержкам за период. */
export type TPrepTotals = {
  itemsCount: number;
  avgPrepSeconds: number;
  medianPrepSeconds: number;
  delayedCount: number;
  /** доля задержанных позиций в %; null если позиций не было */
  delayedRatePct: number | null;
  avgDelayedPrepSeconds: number;
  avgOverrunSeconds: number;
  /** доля позиций, уложившихся в sla, в %; null если sla/позиций нет */
  slaCompliancePct: number | null;
};

/** Статистика приготовления по блюду. */
export type TPrepProductRow = {
  productId: number | null;
  productName: string;
  area: string | null;
  sla: number | null;
  itemsCount: number;
  avgPrepSeconds: number;
  minPrepSeconds: number;
  maxPrepSeconds: number;
  medianPrepSeconds: number;
  delayedCount: number;
  avgOverrunSeconds: number;
  slaCompliancePct: number | null;
};

/** Статистика приготовления по сотруднику. */
export type TPrepAssigneeRow = {
  assigneeId: number | null;
  name: string | null;
  itemsCount: number;
  avgPrepSeconds: number;
  delayedCount: number;
  slaCompliancePct: number | null;
};

/** Статистика приготовления и задержек за период. */
export type TDashboardPrepTime = {
  /** фактические границы периода (включительно), 'YYYY-MM-DD' */
  from: string;
  to: string;
  /** IANA-таймзона компании, в которой считались границы суток */
  timezone: string;
  totals: TPrepTotals;
  byProduct: TPrepProductRow[];
  byAssignee: TPrepAssigneeRow[];
};

export type TDashboardPrepTimeResponse = TDataResponse<TDashboardPrepTime>;
