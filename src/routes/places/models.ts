import type { RawPlaceType } from '../../models/places.ts';
import type { TDataResponse } from '../../utils/response';

type PlaceRequestFieldsType = {
  name: string;
  description?: string;
  zone_id: number;
};

export type AddPlaceRequest = {
  Body: {
    id?: number;
  } & PlaceRequestFieldsType;
  Reply: TDataResponse<RawPlaceType>;
};

export type EditPlaceRequest = {
  Body: {
    id: number;
  } & PlaceRequestFieldsType;
  Reply: TDataResponse<RawPlaceType>;
};
