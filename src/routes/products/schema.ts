import { z } from 'zod';

import { createMaxLengthSchema, ProductNameSchema } from '../../utils/schema/common.ts';

export const AddProductSchema = z.object({
  company_id: z.coerce.number().positive().optional(),
  category_id: z.coerce.number().nullable().optional(),
  area: z.enum(['kitchen', 'bar']),
  name: ProductNameSchema,
  description: createMaxLengthSchema('description', 128).optional(),
  price: z.coerce.number().min(0.1),
  sla: z.coerce.number().min(1),
  sort: z.coerce.number().min(0).optional(),
  is_active: z.coerce.boolean(),
});

export const EditProductSchema = AddProductSchema.extend({
  id: z.number(),
});
