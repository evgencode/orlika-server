import { z } from 'zod';

import { CategoryNameSchema, createMaxLengthSchema } from '../../utils/schema/common.ts';

export const AddCategorySchema = z.object({
  name: CategoryNameSchema,
  description: createMaxLengthSchema('description', 128).optional(),
  parent_id: z.coerce.number().optional(),
});

export const EditCategorySchema = z.object({
  id: z.number(),
  name: CategoryNameSchema,
  description: createMaxLengthSchema('description', 128).optional(),
  parent_id: z.coerce.number().optional(),
});
