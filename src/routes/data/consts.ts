import { FALLBACK_LOCALE } from '../../i18n/consts.ts';

import type { TLocale } from '../../i18n/consts.ts';
import type { ResponsibilityAreaType } from '../../models/products.ts';
import type { TStaffRole } from '../../models/user.ts';

/**
 * Демо-данные — это контент, который попадает в БД компании, а не сообщения API,
 * поэтому они не живут в словарях i18n: у них своя структура (цены, папки с
 * картинками, зоны ответственности) и переводятся в них только названия.
 *
 * Набор выбирается по companies.locale в момент генерации (см. index.ts).
 * Пользовательский контент, созданный после генерации, не переводится никогда.
 */

/**
 * Демо-пользователи. Логины генерируются от роли, фотографий нет —
 * сотрудникам выдаётся аватарка из набора (см. AVATAR_PRESET_MIN/AVATAR_PRESET_MAX).
 * Не зависит от локали.
 */
export const DEMO_USERS: { role: TStaffRole }[] = [
  { role: 'waiter' },
  { role: 'kitchen' },
  { role: 'bar' },
];

/** Только отображаемое имя: фамилии демо-сотрудников не заводятся. */
export type DemoPerson = { name: string };

export type DemoZone = { name: string; description: string };

export type DemoPlace = { name: string; description: string; zoneIndex: number };

export type DemoProductMeta = {
  /** подстрока имени файла (латиница), по которой ищется метаданные */
  match: string;
  name: string;
  description: string;
  price: number;
};

export type DemoCategoryMeta = {
  /** имя категории */
  name: string;
  /** папка внутри demo-data/categories и demo-data/products */
  folder: 'salad' | 'beverage';
  /** имя файла изображения категории внутри demo-data/categories/<folder> */
  image: string;
  /** зона ответственности для продуктов этой категории */
  area: ResponsibilityAreaType;
  /** метаданные продуктов (сопоставляются с файлами в demo-data/products/<folder>) */
  products: DemoProductMeta[];
};

export type DemoContent = {
  zones: DemoZone[];
  /** Столы. zoneIndex ссылается на индекс в zones. */
  places: DemoPlace[];
  /** Мужские имена (для ролей kitchen и bar) */
  peopleMale: DemoPerson[];
  /** Женские имена (для роли waiter) */
  peopleFemale: DemoPerson[];
  categories: DemoCategoryMeta[];
};

const RU_CONTENT: DemoContent = {
  zones: [
    { name: 'Основной зал', description: 'Основное помещение' },
    { name: 'Летняя веранда', description: 'Столики на улице' },
  ],
  places: [
    { name: 'Стол #1', description: 'На две персоны', zoneIndex: 0 },
    { name: 'Стол #2', description: 'На четыре персоны', zoneIndex: 0 },
    { name: 'Стол у окна', description: 'С видом на город', zoneIndex: 0 },
  ],
  peopleMale: [
    { name: 'Александр' },
    { name: 'Дмитрий' },
    { name: 'Максим' },
    { name: 'Иван' },
    { name: 'Сергей' },
  ],
  peopleFemale: [
    { name: 'Анна' },
    { name: 'Мария' },
    { name: 'Екатерина' },
    { name: 'Ольга' },
    { name: 'Наталья' },
  ],
  categories: [
    {
      name: 'Салаты',
      folder: 'salad',
      image: 'salad.png',
      area: 'kitchen',
      products: [
        {
          match: 'georgian',
          name: 'Грузинский салат',
          description: 'Томаты с хрустящим баклажаном',
          price: 450,
        },
        {
          match: 'greek',
          name: 'Греческий салат',
          description: 'Овощи с сыром фета и оливками',
          price: 480,
        },
        {
          match: 'caesar',
          name: 'Цезарь',
          description: 'Классический салат с курицей и пармезаном',
          price: 520,
        },
      ],
    },
    {
      name: 'Напитки',
      folder: 'beverage',
      image: 'beverage.png',
      area: 'bar',
      products: [
        {
          match: 'cappuccino',
          name: 'Капучино',
          description: 'Кофе с нежной молочной пеной',
          price: 220,
        },
        {
          match: 'latte',
          name: 'Латте',
          description: 'Кофе с молоком',
          price: 240,
        },
        {
          match: 'lemonade',
          name: 'Лимонад',
          description: 'Освежающий домашний лимонад',
          price: 280,
        },
      ],
    },
  ],
};

const EN_CONTENT: DemoContent = {
  zones: [
    { name: 'Main hall', description: 'Indoor seating' },
    { name: 'Summer terrace', description: 'Outdoor tables' },
  ],
  places: [
    { name: 'Table #1', description: 'Seats two', zoneIndex: 0 },
    { name: 'Table #2', description: 'Seats four', zoneIndex: 0 },
    { name: 'Window table', description: 'With a city view', zoneIndex: 0 },
  ],
  peopleMale: [
    { name: 'James' },
    { name: 'Daniel' },
    { name: 'Michael' },
    { name: 'Thomas' },
    { name: 'Robert' },
  ],
  peopleFemale: [
    { name: 'Anna' },
    { name: 'Maria' },
    { name: 'Kate' },
    { name: 'Olivia' },
    { name: 'Natalie' },
  ],
  categories: [
    {
      name: 'Salads',
      folder: 'salad',
      image: 'salad.png',
      area: 'kitchen',
      products: [
        {
          match: 'georgian',
          name: 'Georgian salad',
          description: 'Tomatoes with crispy eggplant',
          price: 450,
        },
        {
          match: 'greek',
          name: 'Greek salad',
          description: 'Vegetables with feta cheese and olives',
          price: 480,
        },
        {
          match: 'caesar',
          name: 'Caesar',
          description: 'Classic salad with chicken and parmesan',
          price: 520,
        },
      ],
    },
    {
      name: 'Beverages',
      folder: 'beverage',
      image: 'beverage.png',
      area: 'bar',
      products: [
        {
          match: 'cappuccino',
          name: 'Cappuccino',
          description: 'Coffee with delicate milk foam',
          price: 220,
        },
        {
          match: 'latte',
          name: 'Latte',
          description: 'Coffee with milk',
          price: 240,
        },
        {
          match: 'lemonade',
          name: 'Lemonade',
          description: 'Refreshing homemade lemonade',
          price: 280,
        },
      ],
    },
  ],
};

const DEMO_CONTENT: Record<TLocale, DemoContent> = {
  en: EN_CONTENT,
  ru: RU_CONTENT,
};

export const getDemoContent = (locale: TLocale): DemoContent =>
  DEMO_CONTENT[locale] ?? DEMO_CONTENT[FALLBACK_LOCALE];

/**
 * Возвращает подходящий список персон по роли:
 * официант (waiter) — женские имена/фамилии, кухня и бар — мужские.
 */
export const getDemoPeopleByRole = (content: DemoContent, role: TStaffRole): DemoPerson[] =>
  role === 'waiter' ? content.peopleFemale : content.peopleMale;
