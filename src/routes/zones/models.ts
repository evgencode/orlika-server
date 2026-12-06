import type { ZoneType } from '../../models/zones.ts';
import type { TDataResponse } from '../../utils/response';

export type AddZoneRequest = {
  Body: {
    id?: number;
    name: string;
    description?: string;
  };
  Reply: TDataResponse<ZoneType>;
};

export type EditZoneRequest = {
  Body: {
    id: number;
    name: string;
    description?: string;
  };
  Reply: TDataResponse<ZoneType>;
};
