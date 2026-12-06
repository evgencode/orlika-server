import { getPlaceholders } from '../db';

import type { IFilterItem, IOrdersQuery } from '../../models/orders.ts';

type GetSqlOrdersPropsType = {
  // placeNull - на доставку
  filterType: 'id' | 'place' | 'placeNull' | 'kitchen';
};
export const getSqlOrders = ({ filterType }: GetSqlOrdersPropsType) => {
  let condition = `WHERE ord.id = -1`;
  if (filterType === 'id') {
    condition = `WHERE ord.id = $1`;
  }
  if (filterType === 'place') {
    // открытые заказы: new(1), in_progress(2), precheck(5) — стол ещё занят
    condition = `WHERE ord.place_id = $1 AND ord.company_id = $2 AND ord.status_id IN (1, 2, 5)`;
  }
  if (filterType === 'placeNull') {
    // открытые заказы: new(1), in_progress(2), precheck(5)
    condition = `WHERE ord.place_id IS NULL AND ord.company_id = $1 AND ord.status_id IN (1, 2, 5)`;
  }
  if (filterType === 'kitchen') {
    // кухня видит только заказы в работе (2); precheck кухню не касается
    condition = `WHERE ord.company_id = $1 AND ord.status_id IN (1, 2, 5)`;
  }
  return `
    SELECT
      ord.id,
      ord.user_id,
      ord.status_id,
      ord.discount,
      ord.created_dt,
      ord.in_progress_dt,
      ord.done_dt,
      ord.cancel_dt,
      ord.cancel_reason,
      ord.place_id,
      ord.company_id,
      ord.note,
      ord.order_number,
      ord.order_uid,
      ords.status
    FROM orders ord
    JOIN order_status AS ords ON ord.status_id = ords.id
    ${condition}
    ORDER BY created_dt DESC`;
};

type GetSqlOrderItemsPropsType = {
  filterType: 'orderIds' | 'ids' | 'id' | 'kitchen';
  colCount?: number;
};
export const getSqlOrderItems = ({ filterType, colCount = 1 }: GetSqlOrderItemsPropsType) => {
  let condition = `WHERE oi.id = -1`;
  const placeholders = getPlaceholders({ rowCount: 1, colCount });
  if (filterType === 'orderIds') {
    condition = `WHERE oi.order_id IN ${placeholders}`;
  }
  if (filterType === 'ids') {
    condition = `WHERE oi.id IN ${placeholders}`;
  }
  if (filterType === 'id') {
    condition = `WHERE oi.id = $1`;
  }
  if (filterType === 'kitchen') {
    condition =
      'WHERE orders.status_id IN (2, 5) AND orders.company_id = $1 AND products.area = $2';
  }
  return `
    SELECT
      oi.id,
      oi.order_id,
      orders.user_id,
      orders.company_id,
      oi.product_id,
      oi.price,
      oi.assignee_id,
      oi.status_id,
      oi.created_dt,
      oi.in_progress_dt,
      oi.product_name,
      oi.cancel_reason,
      oi_status.status,
      pl.id AS place_id,
      pl.name AS place_name
    FROM order_items AS oi
    JOIN orders ON oi.order_id = orders.id
    JOIN order_items_status AS oi_status ON oi.status_id = oi_status.id
    LEFT JOIN places AS pl ON orders.place_id = pl.id
    LEFT JOIN products ON oi.product_id = products.id
    ${condition}
    ORDER BY oi.id DESC`;
};

/**
 * Whitelist полей, по которым разрешены фильтрация и сортировка.
 * `sql` — выражение в контексте baseFromSql, `type` — как интерпретировать оператор и значение.
 * Колонки, которой нет в этой мапе, для клиента не существует: фильтр по ней игнорируется,
 * сортировка откатывается на created_dt.
 */
type FilterFieldTypeType = 'string' | 'number' | 'date';

type JoinType = 'status' | 'place';

type FilterFieldConfigType = {
  sql: string;
  // выражение для ORDER BY, если сортировать надо не по тому же, по чему фильтруем
  sortSql?: string;
  type: FilterFieldTypeType;
  // какой JOIN нужен выражению: без него COUNT ходит в лишнюю таблицу
  needs?: JoinType;
  // колонка может быть NULL — тогда в сортировку добавляем NULLS LAST
  nullable?: boolean;
  // сравнивать и сортировать без учета регистра (через upper); под это нужен
  // выражательный индекс, иначе Postgres пойдет по таблице
  ci?: boolean;
  // значение уникально в пределах компании (есть уникальный индекс) — тогда
  // сортировке не нужен ord.id вторым ключом, порядок и так однозначный
  unique?: boolean;
  // равенство через колонку orders вместо джойна (значение переводим подзапросом-справочником)
  equality?: {
    sql: string;
    lookup: (placeholder: string) => string;
    lookupArray: (placeholder: string) => string;
  };
};

const FIELD_MAP: Record<string, FilterFieldConfigType> = {
  id: { sql: 'ord.id', type: 'number' },
  // Номера заказов в базе разного регистра: старые — hex в нижнем, новые — nanoid
  // в верхнем, поэтому сравниваем и сортируем через upper().
  // unique — под это есть уникальный индекс (company_id, upper(order_uid)).
  order_uid: { sql: 'ord.order_uid', type: 'string', ci: true, unique: true },
  status: {
    sql: 'ords.status',
    // сортируем по ord.status_id: под него есть индекс, а порядок получается
    // по жизненному циклу заказа, а не по алфавиту английских ключей
    sortSql: 'ord.status_id',
    type: 'string',
    needs: 'status',
    // is / not / isAnyOf переводим на ord.status_id: по нему есть индекс, и JOIN не нужен.
    // Подзапрос по справочнику из 5 строк планировщик вычисляет один раз (InitPlan).
    equality: {
      sql: 'ord.status_id',
      lookup: placeholder =>
        `(SELECT os.id FROM order_status os WHERE os.status = ${placeholder}::text)`,
      lookupArray: placeholder =>
        `ARRAY(SELECT os.id FROM order_status os WHERE os.status = ANY(${placeholder}::text[]))`,
    },
  },
  // сумма позиций заказа: денормализована в orders.amount и поддерживается триггером
  // на order_items (см. sql_scripts/2026-07-27_orders_admin_indexes.sql)
  amount: { sql: 'ord.amount', type: 'number' },
  discount: { sql: 'ord.discount', type: 'number', nullable: true },
  created_dt: { sql: 'ord.created_dt', type: 'date' },
  done_dt: { sql: 'ord.done_dt', type: 'date', nullable: true },
  cancel_dt: { sql: 'ord.cancel_dt', type: 'date', nullable: true },
  user_id: { sql: 'ord.user_id', type: 'number', nullable: true },
  // «пусто» для места означает заказ на доставку — это видно по самому заказу
  // фильтруем и сортируем по ord.place_id, а не по названию стола: название живет
  // в другой таблице, а пустой place_id и так означает доставку
  place_id: { sql: 'ord.place_id', type: 'number', nullable: true },
};

/**
 * Приводим операторы MUI DataGrid (у разных типов колонок они называются по-разному)
 * к одному внутреннему набору.
 */
type NormalizedOperatorType =
  | 'equals'
  | 'notEquals'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'contains'
  | 'notContains'
  | 'startsWith'
  | 'endsWith'
  | 'isEmpty'
  | 'isNotEmpty'
  | 'isAnyOf';

const OPERATOR_ALIASES: Record<string, NormalizedOperatorType> = {
  equals: 'equals',
  is: 'equals',
  '=': 'equals',
  doesNotEqual: 'notEquals',
  not: 'notEquals',
  '!=': 'notEquals',
  greaterThan: 'gt',
  after: 'gt',
  '>': 'gt',
  greaterThanOrEqual: 'gte',
  onOrAfter: 'gte',
  '>=': 'gte',
  lessThan: 'lt',
  before: 'lt',
  '<': 'lt',
  lessThanOrEqual: 'lte',
  onOrBefore: 'lte',
  '<=': 'lte',
  contains: 'contains',
  doesNotContain: 'notContains',
  startsWith: 'startsWith',
  endsWith: 'endsWith',
  isEmpty: 'isEmpty',
  isNotEmpty: 'isNotEmpty',
  isAnyOf: 'isAnyOf',
};

// Операторы, которым значение не нужно
const NO_VALUE_OPERATORS: NormalizedOperatorType[] = ['isEmpty', 'isNotEmpty'];

/** filters приходит query-строкой (JSON), Fastify его не разбирает */
export const parseOrdersFilters = (filters: IOrdersQuery['filters']): IFilterItem[] => {
  if (!filters) return [];
  if (Array.isArray(filters)) return filters;
  if (typeof filters !== 'string') return [];

  try {
    const parsed: unknown = JSON.parse(filters);
    return Array.isArray(parsed) ? (parsed as IFilterItem[]) : [];
  } catch {
    return [];
  }
};

/** Выражение для сравнения без учета регистра */
const toCaseInsensitive = (sql: string) => `upper(${sql})`;

/** Экранируем спецсимволы ILIKE, чтобы «50%» искалось как текст, а не как шаблон */
const escapeLikeValue = (value: string) => value.replace(/([%\\_])/g, '\\$1');

const toComparableString = (value: unknown) => (typeof value === 'string' ? value : String(value));

type BuildConditionResultType = {
  sql: string;
  // значения по порядку подстановки; на каждое отводится свой $N
  values: unknown[];
  // JOIN, без которого условие не соберется
  needs?: JoinType;
};

/**
 * Собирает одно условие WHERE для фильтра. Возвращает null, если фильтр применять не нужно
 * (неизвестное поле/оператор или пустое значение — DataGrid шлет незаполненные строки фильтра).
 */
const buildFilterCondition = (
  field: FilterFieldConfigType,
  operator: NormalizedOperatorType,
  rawValue: unknown,
  paramIndex: number,
): BuildConditionResultType | null => {
  const { sql } = field;
  // $N первого (и обычно единственного) параметра условия
  const p = `$${paramIndex}`;

  if (operator === 'isEmpty' || operator === 'isNotEmpty') {
    const isEmpty = operator === 'isEmpty';
    if (field.type !== 'string') {
      return { sql: `${sql} IS ${isEmpty ? '' : 'NOT '}NULL`, values: [] };
    }
    return isEmpty
      ? { sql: `(${sql} IS NULL OR ${sql} = '')`, values: [] }
      : { sql: `(${sql} IS NOT NULL AND ${sql} <> '')`, values: [] };
  }

  if (operator === 'isAnyOf') {
    if (!Array.isArray(rawValue)) return null;
    const items = rawValue.filter(item => item !== null && item !== undefined && item !== '');
    // пустой isAnyOf в DataGrid означает «фильтр не применен»
    if (!items.length) return null;

    if (field.equality) {
      return {
        sql: `${field.equality.sql} = ANY(${field.equality.lookupArray(p)})`,
        values: [items.map(toComparableString)],
      };
    }

    if (field.type === 'number') {
      const numbers = items.map(Number).filter(item => Number.isFinite(item));
      if (!numbers.length) return null;
      return { sql: `${sql} = ANY(${p}::numeric[])`, values: [numbers] };
    }

    if (field.ci) {
      // приводим к верхнему регистру обе стороны — попадаем в выражательный индекс
      return {
        sql: `${toCaseInsensitive(sql)} = ANY(ARRAY(SELECT upper(item) FROM unnest(${p}::text[]) AS item))`,
        values: [items.map(toComparableString)],
      };
    }

    return {
      sql: `${sql} = ANY(${p}::text[])`,
      values: [items.map(toComparableString)],
    };
  }

  if (rawValue === null || rawValue === undefined || rawValue === '') return null;

  if (field.equality && (operator === 'equals' || operator === 'notEquals')) {
    const comparison = operator === 'equals' ? '=' : 'IS DISTINCT FROM';
    return {
      sql: `${field.equality.sql} ${comparison} ${field.equality.lookup(p)}`,
      values: [toComparableString(rawValue)],
    };
  }

  if (field.type === 'date') {
    const date = rawValue instanceof Date ? rawValue : new Date(toComparableString(rawValue));
    if (Number.isNaN(date.getTime())) return null;
    // Клиент присылает начало выбранных суток в своей таймзоне,
    // поэтому сравниваем с полусегментом [день; день + 1).
    const dayStart = date.toISOString();
    const from = `${p}::timestamptz`;
    const to = `${p}::timestamptz + interval '1 day'`;

    switch (operator) {
      case 'equals':
        return { sql: `(${sql} >= ${from} AND ${sql} < ${to})`, values: [dayStart] };
      case 'notEquals':
        return {
          sql: `(${sql} IS NULL OR ${sql} < ${from} OR ${sql} >= ${to})`,
          values: [dayStart],
        };
      // «после» в DataGrid — строго следующий день и позже
      case 'gt':
        return { sql: `${sql} >= ${to}`, values: [dayStart] };
      case 'gte':
        return { sql: `${sql} >= ${from}`, values: [dayStart] };
      case 'lt':
        return { sql: `${sql} < ${from}`, values: [dayStart] };
      case 'lte':
        return { sql: `${sql} < ${to}`, values: [dayStart] };
      default:
        return null;
    }
  }

  if (field.type === 'number') {
    const numberValue = Number(rawValue);
    if (!Number.isFinite(numberValue)) return null;
    const cast = `${p}::numeric`;

    switch (operator) {
      case 'equals':
        return { sql: `${sql} = ${cast}`, values: [numberValue] };
      case 'notEquals':
        return { sql: `(${sql} IS NULL OR ${sql} <> ${cast})`, values: [numberValue] };
      case 'gt':
        return { sql: `${sql} > ${cast}`, values: [numberValue] };
      case 'gte':
        return { sql: `${sql} >= ${cast}`, values: [numberValue] };
      case 'lt':
        return { sql: `${sql} < ${cast}`, values: [numberValue] };
      case 'lte':
        return { sql: `${sql} <= ${cast}`, values: [numberValue] };
      default:
        return null;
    }
  }

  // string: сравнения регистронезависимые, как в DataGrid
  const stringValue = toComparableString(rawValue);
  const escaped = escapeLikeValue(stringValue);
  const cast = `${p}::text`;

  if (field.ci && (operator === 'equals' || operator === 'notEquals')) {
    const ciSql = toCaseInsensitive(sql);
    const ciValue = `upper(${cast})`;

    return operator === 'equals'
      ? { sql: `${ciSql} = ${ciValue}`, values: [stringValue] }
      : { sql: `(${sql} IS NULL OR ${ciSql} <> ${ciValue})`, values: [stringValue] };
  }

  switch (operator) {
    case 'equals':
      return { sql: `${sql} ILIKE ${cast}`, values: [escaped] };
    case 'notEquals':
      return { sql: `(${sql} IS NULL OR ${sql} NOT ILIKE ${cast})`, values: [escaped] };
    case 'contains':
      return { sql: `${sql} ILIKE ${cast}`, values: [`%${escaped}%`] };
    case 'notContains':
      return { sql: `(${sql} IS NULL OR ${sql} NOT ILIKE ${cast})`, values: [`%${escaped}%`] };
    case 'startsWith':
      return { sql: `${sql} ILIKE ${cast}`, values: [`${escaped}%`] };
    case 'endsWith':
      return { sql: `${sql} ILIKE ${cast}`, values: [`%${escaped}`] };
    case 'gt':
      return { sql: `${sql} > ${cast}`, values: [stringValue] };
    case 'gte':
      return { sql: `${sql} >= ${cast}`, values: [stringValue] };
    case 'lt':
      return { sql: `${sql} < ${cast}`, values: [stringValue] };
    case 'lte':
      return { sql: `${sql} <= ${cast}`, values: [stringValue] };
    default:
      return null;
  }
};

const STATUS_JOIN_SQL = 'JOIN order_status AS ords ON ord.status_id = ords.id';
const PLACE_JOIN_SQL = 'LEFT JOIN places AS place ON ord.place_id = place.id';

export const buildOrdersQuery = (companyId: number, queryParams: IOrdersQuery) => {
  const { sort } = queryParams;
  const page = Math.max(Number(queryParams.page) || 0, 0);
  const pageSize = Math.min(Math.max(Number(queryParams.pageSize) || 10, 1), 200);

  // 1. Общая часть (FROM + JOIN). Данные всегда тянут статус и название стола,
  // а вот COUNT джойнит справочники только если по ним фильтруют.
  const baseFromSql = `
    FROM orders ord
    ${STATUS_JOIN_SQL}
    ${PLACE_JOIN_SQL}
  `;

  // 2. Сборка условий WHERE
  // Начинаем с обязательного условия по компании ($1)
  let whereSql = `WHERE ord.company_id = $1`;
  const filterValues: unknown[] = [companyId]; // Массив значений только для фильтрации
  let paramIndex = 2; // Следующий индекс ($2)
  const countJoins = new Set<JoinType>();

  const filters = parseOrdersFilters(queryParams.filters);

  filters.forEach(filter => {
    if (!filter?.field) return;

    const field = FIELD_MAP[filter.field];
    if (!field) return;

    const operator = OPERATOR_ALIASES[filter.operator];
    if (!operator) return;

    // строка фильтра без значения — пользователь еще не дозаполнил панель
    if (!NO_VALUE_OPERATORS.includes(operator) && filter.value === undefined) return;

    const condition = buildFilterCondition(field, operator, filter.value, paramIndex);
    if (!condition) return;

    // условие могло собраться и без справочника (status_id вместо ords.status)
    if (condition.sql.includes('ords.')) countJoins.add('status');
    if (condition.sql.includes('place.')) countJoins.add('place');

    whereSql += ` AND ${condition.sql}`;
    filterValues.push(...condition.values);
    paramIndex += condition.values.length;
  });

  // --- ЗАПРОС 1: COUNT (Количество) ---
  // Используем только filterValues
  const countFromSql = `
    FROM orders ord
    ${countJoins.has('status') ? STATUS_JOIN_SQL : ''}
    ${countJoins.has('place') ? PLACE_JOIN_SQL : ''}
  `;
  const countSql = `SELECT COUNT(ord.id) ${countFromSql} ${whereSql}`;

  // --- ЗАПРОС 2: DATA (Данные) ---
  // Добавляем сортировку и пагинацию
  let dataSql = `
    SELECT
      ord.id,
      ord.user_id,
      ord.status_id,
      ord.amount,
      ord.discount,
      ord.created_dt,
      ord.in_progress_dt,
      ord.done_dt,
      ord.cancel_dt,
      ord.place_id,
      ord.company_id,
      ord.order_number,
      ord.order_uid,
      ords.status,
      place.name as place_name
    ${baseFromSql}
    ${whereSql}
  `;

  // Сортировка
  const [sortField, sortDir] = (sort || '').split(':');
  const sortConfig = FIELD_MAP[sortField];
  const sortColumnSql = sortConfig?.sortSql || sortConfig?.sql || 'ord.created_dt';
  const sortSql = sortConfig?.ci ? toCaseInsensitive(sortColumnSql) : sortColumnSql;
  const direction = sortDir === 'asc' ? 'ASC' : 'DESC';
  // NULLS LAST только там, где NULL вообще бывает: лишняя опция мешает планировщику
  // взять индекс и превращает выборку страницы в сортировку всей таблицы
  const nullsSql = sortConfig?.nullable ? ' NULLS LAST' : '';
  // id вторым ключом в ту же сторону — иначе строки с одинаковым значением
  // «плавают» между страницами. Для уникальной колонки он не нужен: порядок и так
  // однозначный, а лишний ключ мешает планировщику взять готовый порядок из индекса
  const tieBreakerSql = sortConfig?.unique ? '' : `, ord.id ${direction}`;
  dataSql += ` ORDER BY ${sortSql} ${direction}${nullsSql}${tieBreakerSql}`;

  // Пагинация (LIMIT/OFFSET)
  // ВАЖНО: Добавляем значения пагинации в конец массива значений для Data Query
  const limit = pageSize;
  const offset = page * pageSize;

  dataSql += ` LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`;
  const dataValues = [...filterValues, limit, offset]; // явный порядок: limit, offset

  return {
    countSql,
    countValues: filterValues, // Для count limit/offset не нужны
    dataSql,
    dataValues,
  };
};
