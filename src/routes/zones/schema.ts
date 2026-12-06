import { z } from 'zod';

import { UserNameSchema } from '../../utils/schema/common.ts';

export const AddZoneSchema = z.object({
  name: UserNameSchema,
  description: z.string().optional(),
});

export const EditZoneSchema = z.object({
  id: z.number(),
  name: UserNameSchema,
  description: z.string().optional(),
});
