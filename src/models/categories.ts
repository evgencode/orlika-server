export type CategoryType = {
  id: number;
  parent_id: number | null;
  company_id: number;
  name: string;
  description: string | null;
  sort: number;
  created_dt: string;
  updated_dt: string | null;
  image: string | null;
  is_active: boolean;
};
