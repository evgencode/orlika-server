import type { TServerT } from './index.ts';
import type { TServerKey } from './keys.ts';

/**
 * Названия статусов заказов и позиций.
 *
 * Контракт API — машинный код (`status`): 'new' | 'in_progress' | ... Он приходит
 * из order_status.status / order_items_status.status и не зависит от языка.
 * Человекочитаемое `status_name` больше НЕ берётся из БД
 * (order_status.description) — оно собирается здесь по словарю i18n.
 *
 * Наборы кодов заказов и позиций пересекаются и нигде не конфликтуют
 * ('precheck' только у заказа, 'ready' только у позиции), поэтому словарь один:
 * `status.<code>`. Тот же файл словаря забирает клиент и рисует статусы сам.
 */
export const ORDER_STATUS_CODES = ['new', 'in_progress', 'precheck', 'done', 'cancel'] as const;

export const ORDER_ITEM_STATUS_CODES = ['new', 'in_progress', 'ready', 'done', 'cancel'] as const;

/** Название статуса; неизвестный код отдаём как есть, а не пустой строкой. */
export const statusName = (t: TServerT, status: string): string =>
  t(`status.${status}` as TServerKey, { defaultValue: status });

// Ответы плоские (заказ -> позиции), глубже уходить незачем: ограничение защищает
// от случайных циклических/переусложнённых структур.
const MAX_DEPTH = 6;

/**
 * Проставляет `status_name` во всех строках заказов и позиций внутри payload.
 *
 * Маркер строки — пара «строковый `status` + числовой `status_id`»: она есть
 * только у заказов и позиций заказа. Обход рекурсивный и мутирует объект на месте,
 * поэтому вызывать его нужно на данных, которые уже готовы к сериализации
 * (хук preSerialization и SSE-подписчик — см. localize.ts и sse/initRedisSubscriber.ts).
 */
export const localizeStatuses = (node: unknown, t: TServerT, depth = 0): void => {
  if (depth > MAX_DEPTH || !node || typeof node !== 'object' || node instanceof Date) return;

  if (Array.isArray(node)) {
    for (const item of node) localizeStatuses(item, t, depth + 1);
    return;
  }

  const record = node as Record<string, unknown>;

  if (typeof record.status === 'string' && typeof record.status_id === 'number') {
    record.status_name = statusName(t, record.status);
  }

  for (const value of Object.values(record)) localizeStatuses(value, t, depth + 1);
};
