import { FALLBACK_LOCALE } from '../../i18n/consts.ts';

import { getStandardPreview } from './sampleData.ts';

import type { TLocale } from '../../i18n/consts.ts';
import type { WebhookTemplateContext } from './types.ts';

function getNestedValue(source: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((acc, key) => {
    if (acc && typeof acc === 'object' && key in acc) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, source);
}

const mapPath = new Map([
  ['order.items', 'items'],
  ['event.type', 'event'],
  ['order.subtotal', 'order.pricing.subtotal'],
  ['order.discount', 'order.pricing.discount'],
  ['order.total', 'order.pricing.total'],
]);

/**
 * Рекурсивно обходит структуру шаблона и заменяет плейсхолдеры на реальные значения,
 * сохраняя оригинальные типы данных (number, boolean, array, object).
 */
function resolveTemplateValues(templateValue: unknown, context: WebhookTemplateContext): unknown {
  // Если это строка, проверяем, нет ли в ней плейсхолдера
  if (typeof templateValue === 'string') {
    const trimmed = templateValue.trim();

    // Случай 1: Строка целиком является плейсхолдером, например "{{order.subtotal}}" или "{{json order.items}}"
    // В этом случае мы возвращаем чистое значение из контекста (сохраняя его тип)
    const exactMatch = trimmed.match(/^{{(?:json\s+)?([^}]+)}}$/);
    if (exactMatch) {
      const rawPath = exactMatch[1];
      const path = mapPath.get(rawPath.trim()) || rawPath.trim();
      return getNestedValue(context, path);
    }

    // Случай 2: Плейсхолдер(ы) встроены внутрь текста, например "Цена: {{order.total}} руб."
    // Здесь волей-неволей придется превратить всё в строку.
    if (templateValue.includes('{{')) {
      return templateValue.replace(/{{(?:json\s+)?([^}]+)}}/gs, (_, rawPath: string) => {
        const path = mapPath.get(rawPath.trim()) || rawPath.trim();
        const value = getNestedValue(context, path);
        return value === null || value === undefined ? '' : String(value);
      });
    }
  }

  // Если это массив, обрабатываем каждый его элемент
  if (Array.isArray(templateValue)) {
    return templateValue.map(item => resolveTemplateValues(item, context));
  }

  // Если это объект, обрабатываем все его ключи
  if (templateValue !== null && typeof templateValue === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(templateValue)) {
      result[key] = resolveTemplateValues(val, context);
    }
    return result;
  }

  // Для всех остальных типов (number, boolean и т.д.) возвращаем как есть
  return templateValue;
}

export function buildWebhookBody(params: {
  bodyFormat: 'standard' | 'custom';
  customTemplate: string;
  context?: WebhookTemplateContext;
  /** Локаль демо-payload, если context не передан (превью/тест вебхука). */
  locale?: TLocale;
}): string {
  const context = params.context || getStandardPreview(params.locale ?? FALLBACK_LOCALE);
  if (params.bodyFormat === 'standard') {
    return JSON.stringify(context);
  }

  try {
    // 1. Парсим кастомный шаблон как JSON
    const parsedTemplate = JSON.parse(params.customTemplate);

    // 2. Наполняем его реальными данными с сохранением типов
    const resolvedData = resolveTemplateValues(parsedTemplate, context);

    // 3. Возвращаем красиво оформленную JSON-строку
    return JSON.stringify(resolvedData, null, 2);
  } catch (error) {
    // На случай, если в customTemplate передан невалидный JSON (например, просто текст)
    // Откатываемся к базовому строковому рендерингу, чтобы не бросать фатальную ошибку
    return `// Template parsing error: ${(error as Error).message}\n${params.customTemplate}`;
  }
}
