import { z } from 'zod';

import { issue } from '../../i18n/issue.ts';

const PLACE_NAME_MAX = 64;

export const EditPlaceSchema = z.object({
  id: z.int().optional(),
  name: z
    .string()
    .trim()
    .min(1, { message: issue('validation.placeName.required') })
    .max(PLACE_NAME_MAX, {
      message: issue('validation.placeName.max', { max: PLACE_NAME_MAX }),
    }),
  description: z.string().optional(),
  zone_id: z
    .int({ message: issue('validation.zoneId.required') })
    .positive({ message: issue('validation.zoneId.required') }),
});

export type EditPlaceFields = z.infer<typeof EditPlaceSchema>;
