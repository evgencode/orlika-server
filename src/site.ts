import { resolveSiteConfig } from '../config/site.ts';

import type { TSiteConfig } from '../config/site.ts';

let cached: TSiteConfig | undefined;

export const siteConfig = (): TSiteConfig => (cached ??= resolveSiteConfig(process.env));

export type { TSiteConfig };
