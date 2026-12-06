/**
 * Публичное QR-меню ресторана: то, что видит гость, отсканировав код.
 *
 * Только витрина: ни служебных полей (area, sla, company_id), ни неактивных
 * категорий и блюд. Контракт намеренно отделён от CategoryType/ProductType,
 * чтобы новое служебное поле в админских типах не утекло гостю случайно.
 */
export type PublicMenuCompanyType = {
  name: string;
  description: string | null;
  image: string | null;
};

export type PublicMenuCategoryType = {
  id: number;
  parent_id: number | null;
  name: string;
  description: string | null;
  image: string | null;
  sort: number;
};

export type PublicMenuProductType = {
  id: number;
  category_id: number | null;
  name: string;
  description: string | null;
  image: string | null;
  price: number;
  sort: number;
};

export type PublicMenuType = {
  company: PublicMenuCompanyType;
  categories: PublicMenuCategoryType[];
  products: PublicMenuProductType[];
};
