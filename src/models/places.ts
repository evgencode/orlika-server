export type PlaceUserFieldsType = {
  user_id: number | null;
  user_name: string | null;
  /** Логин — сид для генерируемой аватарки на клиенте. */
  user_username: string | null;
  user_avatar: number | null;
  user_image: string | null;
};

export type RawPlaceType = {
  id: number;
  user_id: number | null;
  name: string;
  description: string | null;
  company_id: number;
  zone_id: number;
  sort: number;
  created_dt: string;
};

export type PlaceType = {
  id: number;
  name: string;
  description: string | null;
  company_id: number;
  zone_id: number;
  sort: number;
  created_dt: string;
} & PlaceUserFieldsType;
