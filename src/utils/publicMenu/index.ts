import { customAlphabet } from 'nanoid';

/**
 * Категории, которые видит гость: активная категория показывается, только если
 * активна вся цепочка её родителей. На вход — уже отобранные активные категории
 * компании (простой запрос по company_id), неактивный родитель в этом списке
 * просто отсутствует — и вся ветка под ним отпадает.
 *
 * Меню одного заведения — десятки, от силы сотни строк, поэтому дерево собираем
 * в памяти, а не рекурсивным CTE в SQL.
 */
export const filterVisibleCategories = <T extends { id: number; parent_id: number | null }>(
  categories: T[],
): T[] => {
  const byId = new Map(categories.map(category => [category.id, category]));
  const visible = new Map<number, boolean>();

  const isVisible = (category: T, depth: number): boolean => {
    const known = visible.get(category.id);
    if (known !== undefined) return known;

    let result = true;
    if (category.parent_id !== null) {
      const parent = byId.get(category.parent_id);
      // depth — защита от цикла в parent_id (битые данные не должны вешать запрос)
      result = Boolean(parent) && depth < byId.size && isVisible(parent as T, depth + 1);
    }
    visible.set(category.id, result);
    return result;
  };

  return categories.filter(category => isVisible(category, 0));
};

/**
 * Токен ссылки на меню. Без похожих символов (0/O, 1/I/l): его могут
 * переписывать с распечатки руками. 12 символов из 55 — перебрать нереально.
 */
export const generateMenuToken = customAlphabet(
  '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz',
  12,
);

/** Формат токена — отсекаем мусор до похода в БД. */
export const isMenuTokenFormat = (token: unknown): token is string =>
  typeof token === 'string' && /^[\dA-Za-z]{8,16}$/.test(token);
