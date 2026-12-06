type GetSqlPlacesPropsType = {
  filterType: 'id';
};

export const getSqlPlaces = ({ filterType }: GetSqlPlacesPropsType) => {
  let condition = `WHERE pl.id = -1`;
  if (filterType === 'id') {
    condition = `WHERE pl.id = $1 AND pl.is_active = TRUE`;
  }
  return `
    SELECT
       pl.id,
       pl.name,
       pl.description,
       pl.user_id,
       pl.company_id,
       pl.zone_id,
       pl.sort,
       pl.created_dt,
       u.name user_name,
       u.username user_username,
       u.avatar user_avatar,
       u.image user_image,
       u.role
   FROM places pl
   LEFT JOIN users u ON pl.user_id = u.id
   ${condition}`;
};
