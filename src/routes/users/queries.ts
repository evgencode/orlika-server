type PropsType = {
  filterType: 'id' | 'users';
};

export const getSqlUsers = ({ filterType }: PropsType) => {
  let condition = `WHERE u.id = -1`;
  if (filterType === 'id') {
    condition = `WHERE u.id = $1`;
  }
  if (filterType === 'users') {
    condition = `WHERE u.company_id = $1 AND u.role != 'admin'`;
  }

  return `
      SELECT
        u.id,
        u.username,
        u.company_id,
        u.role,
        u.is_active,
        u.name,
        u.avatar,
        u.image,
        co.name as company_name,
        co.description as company_description,
        co.image as company_image
      FROM users u
      INNER JOIN companies co ON u.company_id = co.id
      ${condition}`;
};
