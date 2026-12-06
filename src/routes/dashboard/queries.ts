/**
 * SQL-запросы дашборда (/api/dashboard).
 *
 * Соглашения:
 *  - Скоуп по company_id ($1).
 *  - Таймзона компании (IANA, companies.timezone) передаётся параметром; границы
 *    суток считаются в местном времени компании.
 *  - Статусы (reference-таблицы):
 *      order_status:        1=new, 2=in_progress, 3=done, 4=cancel
 *      order_items_status:  1=new, 2=in_progress, 3=ready, 5=done, 4=cancel
 *  - Выручка заказа = SUM(order_items.price) по завершённым позициям (status_id = 5)
 *    минус orders.discount.
 *  - Завершённые заказы атрибутируются по done_dt, отменённые — по cancel_dt.
 */

/**
 * Сводная статистика за период для дашборда (одна строка):
 * выручка (с учётом скидки), число завершённых и отменённых заказов, сумма скидок.
 *
 * Период задаётся местными датами компании (границы включительно) и превращается
 * в полуинтервал [from 00:00; to+1 00:00) местного времени:
 *   ($2::date)::timestamp AT TIME ZONE $4 — местная полночь начала как timestamptz.
 *
 * Параметры: $1 companyId, $2 from ('YYYY-MM-DD'), $3 to ('YYYY-MM-DD'), $4 tz.
 */
export const dashboardStatsSql = (): string => `
  WITH b AS (
    SELECT
      (($2::date)::timestamp     AT TIME ZONE $4) AS p_start,
      ((($3::date + 1)::timestamp) AT TIME ZONE $4) AS p_end
  ),
  done_orders AS (
    SELECT
      o.id,
      COALESCE(SUM(oi.price) FILTER (WHERE oi.status_id = 5), 0) - COALESCE(o.discount, 0) AS total,
      COALESCE(o.discount, 0) AS discount
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    WHERE o.company_id = $1
      AND o.status_id = 3
      AND o.done_dt >= (SELECT p_start FROM b)
      AND o.done_dt <  (SELECT p_end   FROM b)
    GROUP BY o.id
  )
  SELECT
    COALESCE((SELECT SUM(total)    FROM done_orders), 0) AS revenue,
    (SELECT COUNT(*) FROM done_orders)                   AS completed_count,
    COALESCE((SELECT SUM(discount) FROM done_orders), 0) AS discounts,
    (SELECT COUNT(*)
       FROM orders o
       WHERE o.company_id = $1
         AND o.status_id = 4
         AND o.cancel_dt >= (SELECT p_start FROM b)
         AND o.cancel_dt <  (SELECT p_end   FROM b))     AS cancelled_count`;

/**
 * Нагрузка по часам суток (0..23) за один день, местное время компании.
 * Атрибуция — по done_dt (когда заказ закрыт), как в /stats и разбивках:
 * берём только завершённые заказы (status_id = 3), выручка заказа = сумма
 * завершённых позиций (status_id = 5) минус скидка. Благодаря этому сумма по
 * ряду сходится со сводкой /stats за тот же день. Часы без заказов в выборку
 * не попадают — роут дозаполняет ряд нулями до полных 24 точек.
 * Параметры: $1 companyId, $2 date ('YYYY-MM-DD'), $3 tz.
 */
export const workloadByHourSql = (): string => `
  WITH b AS (
    SELECT
      (($2::date)::timestamp       AT TIME ZONE $3) AS p_start,
      ((($2::date + 1)::timestamp) AT TIME ZONE $3) AS p_end
  ),
  lo AS (
    SELECT
      o.id,
      o.done_dt,
      COALESCE(SUM(oi.price) FILTER (WHERE oi.status_id = 5), 0) - COALESCE(o.discount, 0) AS total
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    WHERE o.company_id = $1
      AND o.status_id = 3
      AND o.done_dt >= (SELECT p_start FROM b)
      AND o.done_dt <  (SELECT p_end   FROM b)
    GROUP BY o.id
  )
  SELECT
    EXTRACT(HOUR FROM done_dt AT TIME ZONE $3)::int AS hour,
    COUNT(*)                   AS orders,
    COALESCE(SUM(total), 0)    AS revenue
  FROM lo
  GROUP BY hour
  ORDER BY hour`;

/**
 * Нагрузка по дням за период (границы включительно), местные даты компании.
 * Методика та же, что в workloadByHourSql: завершённые заказы (status_id = 3)
 * атрибутируются по done_dt, выручка — сумма завершённых позиций минус скидка.
 * Дни без заказов в выборку не попадают — роут дозаполняет ряд нулями на весь
 * период.
 * Параметры: $1 companyId, $2 from ('YYYY-MM-DD'), $3 to ('YYYY-MM-DD'), $4 tz.
 */
export const workloadByDaySql = (): string => `
  WITH b AS (
    SELECT
      (($2::date)::timestamp       AT TIME ZONE $4) AS p_start,
      ((($3::date + 1)::timestamp) AT TIME ZONE $4) AS p_end
  ),
  lo AS (
    SELECT
      o.id,
      o.done_dt,
      COALESCE(SUM(oi.price) FILTER (WHERE oi.status_id = 5), 0) - COALESCE(o.discount, 0) AS total
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    WHERE o.company_id = $1
      AND o.status_id = 3
      AND o.done_dt >= (SELECT p_start FROM b)
      AND o.done_dt <  (SELECT p_end   FROM b)
    GROUP BY o.id
  )
  SELECT
    to_char((done_dt AT TIME ZONE $4)::date, 'YYYY-MM-DD') AS day,
    COUNT(*)                AS orders,
    COALESCE(SUM(total), 0) AS revenue
  FROM lo
  GROUP BY day
  ORDER BY day`;

// Общие CTE разбивок за период: границы (b) + итоги завершённых заказов (ot).
// Завершённые заказы атрибутируются по done_dt, выручка заказа = сумма
// завершённых позиций (status_id = 5) минус скидка — как в /stats.
// Параметры: $1 companyId, $2 from ('YYYY-MM-DD'), $3 to ('YYYY-MM-DD'), $4 tz.
const PERIOD_COMPLETED_TOTALS = `
  b AS (
    SELECT
      (($2::date)::timestamp       AT TIME ZONE $4) AS p_start,
      ((($3::date + 1)::timestamp) AT TIME ZONE $4) AS p_end
  ),
  ot AS (
    SELECT
      o.id,
      o.place_id,
      o.user_id,
      COALESCE(SUM(oi.price) FILTER (WHERE oi.status_id = 5), 0) - COALESCE(o.discount, 0) AS total
    FROM orders o
    LEFT JOIN order_items oi ON oi.order_id = o.id
    WHERE o.company_id = $1
      AND o.status_id = 3
      AND o.done_dt >= (SELECT p_start FROM b)
      AND o.done_dt <  (SELECT p_end   FROM b)
    GROUP BY o.id
  )`;

/**
 * Заказы и выручка по столам (places) за период.
 * Параметры: $1 companyId, $2 from, $3 to, $4 tz.
 */
export const byPlaceSql = (): string => `
  WITH ${PERIOD_COMPLETED_TOTALS}
  SELECT
    ot.place_id,
    pl.name AS place_name,
    z.name  AS zone_name,
    COUNT(*)                   AS orders_count,
    COALESCE(SUM(ot.total), 0) AS revenue,
    COALESCE(AVG(ot.total), 0) AS avg_check
  FROM ot
  LEFT JOIN places pl ON pl.id = ot.place_id
  LEFT JOIN zones  z  ON z.id  = pl.zone_id
  GROUP BY ot.place_id, pl.name, z.name
  ORDER BY revenue DESC`;

/**
 * Заказы и выручка по официантам (users) за период.
 * Параметры: $1 companyId, $2 from, $3 to, $4 tz.
 */
export const byWaiterSql = (): string => `
  WITH ${PERIOD_COMPLETED_TOTALS}
  SELECT
    ot.user_id,
    u.name,
    COUNT(*)                   AS orders_count,
    COALESCE(SUM(ot.total), 0) AS revenue,
    COALESCE(AVG(ot.total), 0) AS avg_check
  FROM ot
  LEFT JOIN users u ON u.id = ot.user_id
  GROUP BY ot.user_id, u.name
  ORDER BY revenue DESC`;

/**
 * Продажи по блюдам за период: завершённые позиции (status_id = 5) завершённых
 * заказов, qty и выручка по каждому продукту + категория и зона (kitchen/bar).
 * Параметры: $1 companyId, $2 from, $3 to, $4 tz, ($5 limit — опционально).
 */
export const dishesSql = (withLimit: boolean): string => `
  WITH b AS (
    SELECT
      (($2::date)::timestamp       AT TIME ZONE $4) AS p_start,
      ((($3::date + 1)::timestamp) AT TIME ZONE $4) AS p_end
  )
  SELECT
    oi.product_id,
    oi.product_name,
    p.category_id,
    c.name AS category_name,
    p.area,
    COUNT(*)                   AS qty,
    COALESCE(SUM(oi.price), 0) AS revenue
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  LEFT JOIN products   p ON p.id = oi.product_id
  LEFT JOIN categories c ON c.id = p.category_id
  WHERE o.company_id = $1
    AND o.status_id = 3
    AND oi.status_id = 5
    AND o.done_dt >= (SELECT p_start FROM b)
    AND o.done_dt <  (SELECT p_end   FROM b)
  GROUP BY oi.product_id, oi.product_name, p.category_id, c.name, p.area
  ORDER BY revenue DESC
  ${withLimit ? 'LIMIT $5' : ''}`;

// Общие CTE статистики приготовления за период: границы (b) + завершённые
// позиции (items, status_id = 5) с длительностью new -> done в секундах,
// sla и зоной продукта. Позиции атрибутируются по oi.done_dt.
// Параметры: $1 companyId, $2 from ('YYYY-MM-DD'), $3 to ('YYYY-MM-DD'), $4 tz.
const PREP_ITEMS_PERIOD = `
  b AS (
    SELECT
      (($2::date)::timestamp       AT TIME ZONE $4) AS p_start,
      ((($3::date + 1)::timestamp) AT TIME ZONE $4) AS p_end
  ),
  items AS (
    SELECT
      oi.product_id,
      oi.product_name,
      oi.assignee_id,
      p.area,
      p.sla,
      EXTRACT(EPOCH FROM (oi.done_dt - oi.created_dt)) AS prep_seconds
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    LEFT JOIN products p ON p.id = oi.product_id
    WHERE o.company_id = $1
      AND oi.status_id = 5
      AND oi.done_dt IS NOT NULL
      AND oi.done_dt >= (SELECT p_start FROM b)
      AND oi.done_dt <  (SELECT p_end   FROM b)
  )`;

/**
 * Сводная статистика приготовления и задержек за период (одна строка).
 * Параметры: $1 companyId, $2 from, $3 to, $4 tz.
 */
export const prepTotalsSql = (): string => `
  WITH ${PREP_ITEMS_PERIOD}
  SELECT
    COUNT(*) AS items_count,
    ROUND(AVG(prep_seconds))                                         AS avg_prep_seconds,
    ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY prep_seconds)) AS median_prep_seconds,
    COUNT(*) FILTER (WHERE prep_seconds > sla)                       AS delayed_count,
    ROUND(AVG(prep_seconds) FILTER (WHERE prep_seconds > sla))       AS avg_delayed_prep_seconds,
    ROUND(AVG(GREATEST(prep_seconds - sla, 0)))                      AS avg_overrun_seconds,
    ROUND(100.0 * COUNT(*) FILTER (WHERE prep_seconds <= sla) / NULLIF(COUNT(*), 0), 1) AS sla_compliance_pct
  FROM items
  WHERE prep_seconds IS NOT NULL`;

/**
 * Статистика приготовления по блюдам за период: среднее/медиана/мин/макс
 * времени new→done, sla, число задержек (prep > sla), среднее превышение.
 * Параметры: $1 companyId, $2 from, $3 to, $4 tz.
 */
export const prepByProductSql = (): string => `
  WITH ${PREP_ITEMS_PERIOD}
  SELECT
    product_id,
    product_name,
    area,
    MAX(sla) AS sla,
    COUNT(*) AS items_count,
    ROUND(AVG(prep_seconds))                                         AS avg_prep_seconds,
    ROUND(MIN(prep_seconds))                                         AS min_prep_seconds,
    ROUND(MAX(prep_seconds))                                         AS max_prep_seconds,
    ROUND(percentile_cont(0.5) WITHIN GROUP (ORDER BY prep_seconds)) AS median_prep_seconds,
    COUNT(*) FILTER (WHERE prep_seconds > sla)                       AS delayed_count,
    ROUND(AVG(GREATEST(prep_seconds - sla, 0)))                      AS avg_overrun_seconds,
    ROUND(100.0 * COUNT(*) FILTER (WHERE prep_seconds <= sla) / NULLIF(COUNT(*), 0), 1) AS sla_compliance_pct
  FROM items
  WHERE prep_seconds IS NOT NULL
  GROUP BY product_id, product_name, area
  ORDER BY delayed_count DESC, avg_prep_seconds DESC`;

/**
 * Статистика приготовления по сотрудникам (assignee) за период.
 * Параметры: $1 companyId, $2 from, $3 to, $4 tz.
 */
export const prepByAssigneeSql = (): string => `
  WITH ${PREP_ITEMS_PERIOD}
  SELECT
    items.assignee_id,
    u.name,
    COUNT(*) AS items_count,
    ROUND(AVG(prep_seconds))                    AS avg_prep_seconds,
    COUNT(*) FILTER (WHERE prep_seconds > sla)  AS delayed_count,
    ROUND(100.0 * COUNT(*) FILTER (WHERE prep_seconds <= sla) / NULLIF(COUNT(*), 0), 1) AS sla_compliance_pct
  FROM items
  LEFT JOIN users u ON u.id = items.assignee_id
  WHERE prep_seconds IS NOT NULL
  GROUP BY items.assignee_id, u.name
  ORDER BY delayed_count DESC, avg_prep_seconds DESC`;
