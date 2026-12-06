import type { TLocale } from '../i18n';

export type CompanyType = {
  id: number;
  name: string;
  description: string | null;
  image: string | null;
  created_dt: string;
  demo_data_generated: boolean;
  // IANA-таймзона ресторана: используется аналитикой (AT TIME ZONE).
  // При регистрации ставится DEFAULT_TIMEZONE, дальше меняется через
  // POST /company/edit — только на зону из списка (TIMEZONES в config/site.ts).
  timezone: string;
  // Язык компании: письма, демо-данные, вебхуки — всё, что рендерится вне HTTP-запроса
  locale: TLocale;
  // Токен публичной ссылки на QR-меню (/m/<token>). NULL — ссылка ещё не создана.
  menu_token: string | null;
  // QR-меню включено: публичная ссылка отдаёт меню только при TRUE.
  menu_enabled: boolean;
};
