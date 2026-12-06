import type { TDataResponse } from '../../utils/response';
import type { MultipartFile, MultipartValue } from '@fastify/multipart';

/**
 * Темы обращений. Человекочитаемые названия живут в словаре писем
 * (`support.topic.*` в src/i18n/locales/<lng>/email.json) — письмо уходит
 * команде поддержки и рендерится на её языке.
 */
export const SUPPORT_TOPICS = ['support', 'error', 'suggestion', 'other'] as const;

export type TopicType = (typeof SUPPORT_TOPICS)[number];

export type SupportFields = {
  topic: TopicType;
  /**
   * Обратный адрес для ответа поддержки. Спрашивается в форме у всех ролей:
   * у администратора логин и так email, но обращение он может завести с адреса,
   * отличного от логина, — например рабочей почты, которую читает не он один.
   */
  email: string;
  phone: string;
  message: string;
  userId: number;
  companyId: number;
};

export type SupportRequest = {
  Body: {
    files?: MultipartFile;
    topic: MultipartValue<TopicType>;
    email: MultipartValue<string>;
    phone: MultipartValue<string>;
    message: MultipartValue<string>;
  };
  Reply: TDataResponse<{ result: boolean }>;
};
