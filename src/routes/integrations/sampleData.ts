import { FALLBACK_LOCALE } from '../../i18n/consts.ts';

import type { TLocale } from '../../i18n/consts.ts';
import type {
  IntegrationOrderItemType,
  IntegrationOrderType,
  WebhookTemplateContext,
} from './types.ts';

/**
 * Демонстрационный payload для превью и тестовой отправки вебхука.
 * Это не сообщения API, а пример данных, который видит интегратор, поэтому
 * тексты живут здесь, а не в словарях i18n — их состав повторяет форму
 * реального заказа.
 */
type TSampleTexts = {
  statusDone: string;
  statusCancel: string;
  cancelReason: string;
  userName: string;
  placeName: string;
  itemFood: string;
  itemDrink: string;
};

const SAMPLE_TEXTS: Record<TLocale, TSampleTexts> = {
  ru: {
    statusDone: 'Завершен',
    statusCancel: 'Отменен',
    cancelReason: 'Причина отмены',
    userName: 'Вася Пупкин',
    placeName: 'Стол #1',
    itemFood: 'Пицца',
    itemDrink: 'Напиток',
  },
  en: {
    statusDone: 'Done',
    statusCancel: 'Cancelled',
    cancelReason: 'Cancellation reason',
    userName: 'John Doe',
    placeName: 'Table #1',
    itemFood: 'Pizza',
    itemDrink: 'Drink',
  },
};

const getTexts = (locale: TLocale): TSampleTexts =>
  SAMPLE_TEXTS[locale] ?? SAMPLE_TEXTS[FALLBACK_LOCALE];

export const getSampleOrder = (locale: TLocale): IntegrationOrderType => {
  const texts = getTexts(locale);
  return {
    id: 123456,
    uid: 'E7Q8TCP28F',
    status: 'done',
    status_name: texts.statusDone,
    created_dt: '2026-06-04T15:41:00',
    in_progress_dt: '2026-06-04T15:41:17',
    done_dt: '2026-06-04T15:41:17',
    cancel_dt: '2026-06-04T15:41:17',
    cancel_reason: texts.cancelReason,
    user_name: texts.userName,
    place_name: texts.placeName,
    pricing: {
      subtotal: 2000,
      discount: 500,
      total: 1500,
    },
  };
};

export const getSampleItems = (locale: TLocale): IntegrationOrderItemType[] => {
  const texts = getTexts(locale);
  return [
    {
      id: 501,
      order_id: 123456,
      name: texts.itemFood,
      price: 900,
      status: 'done',
      status_name: texts.statusDone,
      created_dt: '2026-06-04T15:41:17',
      in_progress_dt: '2026-06-04T15:41:26',
      ready_dt: '',
      done_dt: '',
      cancel_dt: '',
      cancel_reason: '',
    },
    {
      id: 501,
      name: texts.itemDrink,
      order_id: 123456,
      price: 900,
      status: 'cancel',
      status_name: texts.statusCancel,
      created_dt: '2026-06-04T15:41:17',
      in_progress_dt: '2026-06-04T15:41:28',
      ready_dt: '2026-06-04T15:55:00',
      done_dt: '',
      cancel_dt: '2026-06-04T15:58:02',
      cancel_reason: '',
    },
  ];
};

export const getStandardPreview = (locale: TLocale): WebhookTemplateContext => ({
  event: 'order.done',
  order: getSampleOrder(locale),
  items: getSampleItems(locale),
});
