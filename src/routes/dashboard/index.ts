import { normalizeTimeZone } from '../../utils/common.ts';
import {
  error400Response,
  error403Response,
  errorResponse,
  successResponse,
} from '../../utils/response';

import {
  byPlaceSql,
  byWaiterSql,
  dashboardStatsSql,
  dishesSql,
  prepByAssigneeSql,
  prepByProductSql,
  prepTotalsSql,
  workloadByDaySql,
  workloadByHourSql,
} from './queries.ts';

import type { TMsgParams, TServerKey } from '../../i18n/keys.ts';
import type {
  TDashboardBreakdownQuery,
  TDashboardByPlaceResponse,
  TDashboardByWaiterResponse,
  TDashboardDishesQuery,
  TDashboardDishesResponse,
  TDashboardPrepTimeResponse,
  TDashboardStatsQuery,
  TDashboardStatsResponse,
  TDashboardWorkloadDaysQuery,
  TDashboardWorkloadDaysResponse,
  TDashboardWorkloadHoursResponse,
  TDashboardWorkloadQuery,
  TWorkloadDayPoint,
  TWorkloadHourPoint,
} from './models.ts';
import type { FastifyInstance } from 'fastify';

// ---- helpers -------------------------------------------------------------

// pg возвращает numeric/bigint как строку — приводим к числу.
const toNum = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : 0;
};

// null/строка -> number | null (для процентов, которые могут быть NULL из SQL).
const toNumOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = parseFloat(String(v));
  return Number.isFinite(n) ? n : null;
};

const round2 = (n: number): number => Math.round(n * 100) / 100;
const round1 = (n: number): number => Math.round(n * 10) / 10;

// Максимальное окно периода (границы включительно), дней.
const MAX_PERIOD_DAYS = 31;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

// 'YYYY-MM-DD' -> timestamp UTC-полуночи (мс) или null, если формат/дата невалидны.
// Несуществующие даты вроде 2026-02-30 отбрасываются.
const parseIsoDate = (raw: string): number | null => {
  if (!DATE_RE.test(raw)) return null;
  const ts = Date.parse(`${raw}T00:00:00Z`);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toISOString().slice(0, 10) === raw ? ts : null;
};

// Сегодняшняя дата 'YYYY-MM-DD' в заданной таймзоне (локаль en-CA даёт нужный формат).
const todayInTimeZone = (tz: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());

/** Ошибка разбора периода: код перевода + параметры интерполяции. */
type TPeriodError = { error: TServerKey; errorParams?: TMsgParams };

type TResolvedPeriod = { from: string; to: string } | TPeriodError;

/**
 * Разбор периода из query (?from=YYYY-MM-DD&to=YYYY-MM-DD, границы включительно):
 *  - оба параметра не переданы -> текущий день в таймзоне компании (00:00–24:00);
 *  - передан только один -> 400;
 *  - невалидная дата, from > to или окно больше MAX_PERIOD_DAYS дней -> 400.
 */
const resolvePeriod = (query: TDashboardStatsQuery, tz: string): TResolvedPeriod => {
  const { from, to } = query;
  if (from === undefined && to === undefined) {
    const today = todayInTimeZone(tz);
    return { from: today, to: today };
  }
  if (from === undefined || to === undefined) {
    return { error: 'error.dashboard.periodBothDates' };
  }
  const fromTs = parseIsoDate(from);
  const toTs = parseIsoDate(to);
  if (fromTs === null || toTs === null) {
    return { error: 'error.dashboard.dateFormat' };
  }
  if (fromTs > toTs) {
    return { error: 'error.dashboard.fromAfterTo' };
  }
  const days = Math.round((toTs - fromTs) / DAY_MS) + 1;
  if (days > MAX_PERIOD_DAYS) {
    return { error: 'error.dashboard.periodTooLong', errorParams: { max: MAX_PERIOD_DAYS } };
  }
  return { from, to };
};

// Все даты периода [from; to] включительно, 'YYYY-MM-DD' (для дозаполнения ряда нулями).
const enumerateDays = (from: string, to: string): string[] => {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  const days: string[] = [];
  for (let ts = start; ts <= end; ts += DAY_MS) {
    days.push(new Date(ts).toISOString().slice(0, 10));
  }
  return days;
};

type TResolvedDate = { date: string } | TPeriodError;

/**
 * Разбор одиночной даты из query (?date=YYYY-MM-DD):
 *  - параметр не передан -> текущий день в таймзоне компании;
 *  - невалидная дата -> 400.
 */
const resolveDate = (raw: string | undefined, tz: string): TResolvedDate => {
  if (raw === undefined) return { date: todayInTimeZone(tz) };
  return parseIsoDate(raw) === null ? { error: 'error.dashboard.dateFormat' } : { date: raw };
};

/**
 * Таймзона компании (IANA) из companies.timezone с фолбэком на дефолт
 * (пустое/невалидное значение или ошибка запроса).
 */
async function getCompanyTimezone(fastify: FastifyInstance, companyId: number): Promise<string> {
  try {
    const res = await fastify.pg.query<{ timezone: string | null }>(
      'SELECT timezone FROM companies WHERE id = $1',
      [companyId],
    );
    return normalizeTimeZone(res.rows[0]?.timezone);
  } catch {
    return normalizeTimeZone(null);
  }
}

// ---- routes --------------------------------------------------------------

export function dashboardRoutes(fastify: FastifyInstance) {
  /**
   * Сводка за период для дашборда: выручка (с учётом скидки), завершённые и
   * отменённые заказы, средний чек, доля отмен, сумма скидок.
   * GET /api/dashboard/stats?from=YYYY-MM-DD&to=YYYY-MM-DD (границы включительно,
   * окно 1–31 день). Без параметров — текущий день в таймзоне компании.
   */
  fastify.get<{ Reply: TDashboardStatsResponse; Querystring: TDashboardStatsQuery }>(
    '/stats',
    async (request, reply) => {
      const currentUser = request.currentUser;
      if (currentUser?.role !== 'admin') {
        return reply.status(403).send(error403Response());
      }
      const companyId = currentUser.companyId;

      try {
        const tz = await getCompanyTimezone(fastify, companyId);
        const period = resolvePeriod(request.query, tz);
        if ('error' in period) {
          return reply
            .status(400)
            .send(error400Response({ code: period.error, params: period.errorParams }));
        }

        const res = await fastify.pg.query(dashboardStatsSql(), [
          companyId,
          period.from,
          period.to,
          tz,
        ]);
        const row = (res.rows[0] ?? {}) as Record<string, unknown>;

        const revenue = toNum(row.revenue);
        const ordersCompleted = toNum(row.completed_count);
        const ordersCancelled = toNum(row.cancelled_count);
        const ordersTotal = ordersCompleted + ordersCancelled;

        return reply.send(
          successResponse({
            data: {
              from: period.from,
              to: period.to,
              timezone: tz,
              revenue: round2(revenue),
              ordersCompleted,
              ordersCancelled,
              averageCheck: round2(ordersCompleted > 0 ? revenue / ordersCompleted : 0),
              cancellationRatePct:
                ordersTotal > 0 ? round1((ordersCancelled / ordersTotal) * 100) : null,
              discounts: round2(toNum(row.discounts)),
            },
          }),
        );
      } catch (err) {
        fastify.log.error(err, 'dashboard stats internal error');
        return reply.status(500).send(errorResponse());
      }
    },
  );

  /**
   * Нагрузка по часам (00–24) за выбранный день: число завершённых заказов и
   * их выручка на каждый час местного времени компании. Атрибуция по done_dt —
   * как в /stats, поэтому суммы по ряду сходятся со сводкой за тот же день.
   * Всегда 24 точки, пустые часы — с нулями.
   * GET /api/dashboard/workload/hours?date=YYYY-MM-DD.
   * Без параметра — текущий день в таймзоне компании.
   */
  fastify.get<{
    Reply: TDashboardWorkloadHoursResponse;
    Querystring: TDashboardWorkloadQuery;
  }>('/workload/hours', async (request, reply) => {
    const currentUser = request.currentUser;
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const companyId = currentUser.companyId;

    try {
      const tz = await getCompanyTimezone(fastify, companyId);
      const resolved = resolveDate(request.query.date, tz);
      if ('error' in resolved) {
        return reply
          .status(400)
          .send(error400Response({ code: resolved.error, params: resolved.errorParams }));
      }

      const res = await fastify.pg.query(workloadByHourSql(), [companyId, resolved.date, tz]);

      // Полный ряд 00..23 с нулями — клиенту не нужно дозаполнять ось графика.
      const hours: TWorkloadHourPoint[] = Array.from({ length: 24 }, (_, hour) => ({
        hour,
        orders: 0,
        revenue: 0,
      }));
      for (const row of res.rows as Record<string, unknown>[]) {
        const hour = toNum(row.hour);
        if (hour >= 0 && hour <= 23) {
          hours[hour] = {
            hour,
            orders: toNum(row.orders),
            revenue: round2(toNum(row.revenue)),
          };
        }
      }

      return reply.send(
        successResponse({
          data: { date: resolved.date, timezone: tz, hours },
        }),
      );
    } catch (err) {
      fastify.log.error(err, 'dashboard workload hours internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  /**
   * Нагрузка по дням за выбранный период: число завершённых заказов и их
   * выручка на каждый день периода. Атрибуция по done_dt — как в /stats.
   * Полный ряд — дни без заказов приходят с нулями.
   * GET /api/dashboard/workload/days?from=YYYY-MM-DD&to=YYYY-MM-DD
   * (границы включительно, окно 1–31 день — как у /stats).
   * Без параметров — текущий день в таймзоне компании.
   */
  fastify.get<{
    Reply: TDashboardWorkloadDaysResponse;
    Querystring: TDashboardWorkloadDaysQuery;
  }>('/workload/days', async (request, reply) => {
    const currentUser = request.currentUser;
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const companyId = currentUser.companyId;

    try {
      const tz = await getCompanyTimezone(fastify, companyId);
      const period = resolvePeriod(request.query, tz);
      if ('error' in period) {
        return reply
          .status(400)
          .send(error400Response({ code: period.error, params: period.errorParams }));
      }

      const res = await fastify.pg.query(workloadByDaySql(), [
        companyId,
        period.from,
        period.to,
        tz,
      ]);

      // Полный ряд дней периода с нулями — клиенту не нужно дозаполнять ось графика.
      const byDate = new Map<string, TWorkloadDayPoint>();
      for (const row of res.rows as Record<string, unknown>[]) {
        const date = String(row.day);
        byDate.set(date, {
          date,
          orders: toNum(row.orders),
          revenue: round2(toNum(row.revenue)),
        });
      }
      const days: TWorkloadDayPoint[] = enumerateDays(period.from, period.to).map(
        date => byDate.get(date) ?? { date, orders: 0, revenue: 0 },
      );

      return reply.send(
        successResponse({
          data: { from: period.from, to: period.to, timezone: tz, days },
        }),
      );
    } catch (err) {
      fastify.log.error(err, 'dashboard workload days internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  /**
   * Заказы и выручка по столам за период (по завершённым заказам).
   * GET /api/dashboard/by-place?from=YYYY-MM-DD&to=YYYY-MM-DD
   * (границы включительно, окно 1–31 день — как у /stats).
   * Без параметров — текущий день в таймзоне компании.
   */
  fastify.get<{
    Reply: TDashboardByPlaceResponse;
    Querystring: TDashboardBreakdownQuery;
  }>('/by-place', async (request, reply) => {
    const currentUser = request.currentUser;
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const companyId = currentUser.companyId;

    try {
      const tz = await getCompanyTimezone(fastify, companyId);
      const period = resolvePeriod(request.query, tz);
      if ('error' in period) {
        return reply
          .status(400)
          .send(error400Response({ code: period.error, params: period.errorParams }));
      }

      const res = await fastify.pg.query(byPlaceSql(), [companyId, period.from, period.to, tz]);
      const rows = (res.rows as Record<string, unknown>[]).map(row => ({
        placeId: row.place_id === null ? null : toNum(row.place_id),
        placeName: (row.place_name as string) ?? null,
        zoneName: (row.zone_name as string) ?? null,
        ordersCount: toNum(row.orders_count),
        revenue: round2(toNum(row.revenue)),
        avgCheck: round2(toNum(row.avg_check)),
      }));

      return reply.send(
        successResponse({
          data: { from: period.from, to: period.to, timezone: tz, rows },
        }),
      );
    } catch (err) {
      fastify.log.error(err, 'dashboard by-place internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  /**
   * Заказы и выручка по официантам за период (по завершённым заказам).
   * GET /api/dashboard/by-waiter?from=YYYY-MM-DD&to=YYYY-MM-DD
   * (границы включительно, окно 1–31 день — как у /stats).
   * Без параметров — текущий день в таймзоне компании.
   */
  fastify.get<{
    Reply: TDashboardByWaiterResponse;
    Querystring: TDashboardBreakdownQuery;
  }>('/by-waiter', async (request, reply) => {
    const currentUser = request.currentUser;
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const companyId = currentUser.companyId;

    try {
      const tz = await getCompanyTimezone(fastify, companyId);
      const period = resolvePeriod(request.query, tz);
      if ('error' in period) {
        return reply
          .status(400)
          .send(error400Response({ code: period.error, params: period.errorParams }));
      }

      const res = await fastify.pg.query(byWaiterSql(), [companyId, period.from, period.to, tz]);
      const rows = (res.rows as Record<string, unknown>[]).map(row => ({
        userId: row.user_id === null ? null : toNum(row.user_id),
        name: (row.name as string) ?? null,
        ordersCount: toNum(row.orders_count),
        revenue: round2(toNum(row.revenue)),
        avgCheck: round2(toNum(row.avg_check)),
      }));

      return reply.send(
        successResponse({
          data: { from: period.from, to: period.to, timezone: tz, rows },
        }),
      );
    } catch (err) {
      fastify.log.error(err, 'dashboard by-waiter internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  /**
   * Продажи по блюдам за период (завершённые позиции завершённых заказов):
   * qty и выручка по продукту + категория и зона — для топ/антитоп и свёрток.
   * GET /api/dashboard/dishes?from=YYYY-MM-DD&to=YYYY-MM-DD&limit=20
   * (границы включительно, окно 1–31 день — как у /stats; limit опционален).
   * Без параметров — текущий день в таймзоне компании.
   */
  fastify.get<{
    Reply: TDashboardDishesResponse;
    Querystring: TDashboardDishesQuery;
  }>('/dishes', async (request, reply) => {
    const currentUser = request.currentUser;
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const companyId = currentUser.companyId;

    try {
      const tz = await getCompanyTimezone(fastify, companyId);
      const period = resolvePeriod(request.query, tz);
      if ('error' in period) {
        return reply
          .status(400)
          .send(error400Response({ code: period.error, params: period.errorParams }));
      }

      const limit = Number(request.query.limit);
      const withLimit = Number.isFinite(limit) && limit > 0;
      const values: unknown[] = [companyId, period.from, period.to, tz];
      if (withLimit) values.push(Math.floor(limit));

      const res = await fastify.pg.query(dishesSql(withLimit), values);
      const rows = (res.rows as Record<string, unknown>[]).map(row => ({
        productId: row.product_id === null ? null : toNum(row.product_id),
        productName: (row.product_name as string) ?? '',
        categoryId: row.category_id === null ? null : toNum(row.category_id),
        categoryName: (row.category_name as string) ?? null,
        area: (row.area as string) ?? null,
        qty: toNum(row.qty),
        revenue: round2(toNum(row.revenue)),
      }));

      return reply.send(
        successResponse({
          data: { from: period.from, to: period.to, timezone: tz, rows },
        }),
      );
    } catch (err) {
      fastify.log.error(err, 'dashboard dishes internal error');
      return reply.status(500).send(errorResponse());
    }
  });

  /**
   * Статистика приготовления (new→done) и задержек за период:
   * сводка + по блюдам + по сотрудникам.
   * GET /api/dashboard/prep-time?from=YYYY-MM-DD&to=YYYY-MM-DD
   * (границы включительно, окно 1–31 день — как у /stats).
   * Без параметров — текущий день в таймзоне компании.
   */
  fastify.get<{
    Reply: TDashboardPrepTimeResponse;
    Querystring: TDashboardBreakdownQuery;
  }>('/prep-time', async (request, reply) => {
    const currentUser = request.currentUser;
    if (currentUser?.role !== 'admin') {
      return reply.status(403).send(error403Response());
    }
    const companyId = currentUser.companyId;

    try {
      const tz = await getCompanyTimezone(fastify, companyId);
      const period = resolvePeriod(request.query, tz);
      if ('error' in period) {
        return reply
          .status(400)
          .send(error400Response({ code: period.error, params: period.errorParams }));
      }

      const params = [companyId, period.from, period.to, tz];
      const [totalsRes, productRes, assigneeRes] = await Promise.all([
        fastify.pg.query(prepTotalsSql(), params),
        fastify.pg.query(prepByProductSql(), params),
        fastify.pg.query(prepByAssigneeSql(), params),
      ]);

      const t = (totalsRes.rows[0] ?? {}) as unknown as Record<string, unknown>;
      const itemsCount = toNum(t.items_count);
      const delayedCount = toNum(t.delayed_count);
      const totals = {
        itemsCount,
        avgPrepSeconds: toNum(t.avg_prep_seconds),
        medianPrepSeconds: toNum(t.median_prep_seconds),
        delayedCount,
        delayedRatePct: itemsCount > 0 ? round1((delayedCount / itemsCount) * 100) : null,
        avgDelayedPrepSeconds: toNum(t.avg_delayed_prep_seconds),
        avgOverrunSeconds: toNum(t.avg_overrun_seconds),
        slaCompliancePct: toNumOrNull(t.sla_compliance_pct),
      };

      const byProduct = (productRes.rows as unknown as Record<string, unknown>[]).map(row => ({
        productId: row.product_id === null ? null : toNum(row.product_id),
        productName: (row.product_name as string) ?? '',
        area: (row.area as string) ?? null,
        sla: row.sla === null ? null : toNum(row.sla),
        itemsCount: toNum(row.items_count),
        avgPrepSeconds: toNum(row.avg_prep_seconds),
        minPrepSeconds: toNum(row.min_prep_seconds),
        maxPrepSeconds: toNum(row.max_prep_seconds),
        medianPrepSeconds: toNum(row.median_prep_seconds),
        delayedCount: toNum(row.delayed_count),
        avgOverrunSeconds: toNum(row.avg_overrun_seconds),
        slaCompliancePct: toNumOrNull(row.sla_compliance_pct),
      }));

      const byAssignee = (assigneeRes.rows as unknown as Record<string, unknown>[]).map(row => ({
        assigneeId: row.assignee_id === null ? null : toNum(row.assignee_id),
        name: (row.name as string) ?? null,
        itemsCount: toNum(row.items_count),
        avgPrepSeconds: toNum(row.avg_prep_seconds),
        delayedCount: toNum(row.delayed_count),
        slaCompliancePct: toNumOrNull(row.sla_compliance_pct),
      }));

      return reply.send(
        successResponse({
          data: {
            from: period.from,
            to: period.to,
            timezone: tz,
            totals,
            byProduct,
            byAssignee,
          },
        }),
      );
    } catch (err) {
      fastify.log.error(err, 'dashboard prep-time internal error');
      return reply.status(500).send(errorResponse());
    }
  });
}
