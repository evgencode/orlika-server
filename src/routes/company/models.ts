export type CompanyEditBodyType = {
  name: string;
  description?: string;
  companyId: string;
  // Язык компании (необязательно). Если не передан — не меняется.
  locale?: string;
  // IANA-таймзона ресторана (необязательно). Если не передана — не меняется.
  // Только зона из TIMEZONES, известная Node и Postgres (isSupportedTimeZone).
  timezone?: string;
};

export type CompanyMenuBodyType = {
  // Включить или выключить QR-меню. Не передан — не меняется.
  enabled?: boolean;
  // Перевыпустить ссылку: старый QR-код перестаёт работать.
  regenerate?: boolean;
};

export type CompanyMenuResponseType = {
  menu_token: string | null;
  menu_enabled: boolean;
};
