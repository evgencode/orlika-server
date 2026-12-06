export type TUserRole = 'waiter' | 'kitchen' | 'bar' | 'admin';
export type TStaffRole = Exclude<TUserRole, 'admin'>;

export type TUser = {
  id: number;
  /** Логин: произвольная строка у сотрудников, email у администратора компании. */
  username: string;
  role: TUserRole;
  is_active: boolean;
  /** Отображаемое имя. Фамилия намеренно не хранится (минимизация ПДн). */
  name: string;
  /** 0 — аватарка генерируется из логина на клиенте, 1..24 — иконка из набора. */
  avatar: number;
  /**
   * Путь к загруженной фотографии в статике. Если заполнен — показывается она,
   * иначе `avatar`. Персональные данные: см. миграцию 2026-08-26.
   */
  image: string | null;
  company_id: number;
  company_name: string;
  company_description: string | null;
  company_image: string | null;
};
