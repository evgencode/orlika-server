export type ResponsibilityAreaType = 'kitchen' | 'bar';

export type ProductType = {
  id: number;
  company_id: number;
  category_id: number | null;
  area: ResponsibilityAreaType;
  name: string;
  description?: string | null;
  image?: string | null;
  price: number;
  sort: number;
  sla: number;
  is_active: boolean;
  created_dt: string;
};
