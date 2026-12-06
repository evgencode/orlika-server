// возвращает строчку вида: ($1,$2,$3,$4,$5), ($6,$7,$8,$9,$10),($11,$12,$13,$14,$15) | для rowCount = 3 и colCount = 5
// возвращает строчку вида: ($1,$2,$3,$4) для rowCount = 1 и colCount = 4
type GetPlaceholdersPropsType = {
  rowCount: number;
  colCount: number;
};
export const getPlaceholders = ({ rowCount, colCount }: GetPlaceholdersPropsType) =>
  '(' +
  Array.from({ length: rowCount || 1 })
    .map((_, i) =>
      Array.from({ length: colCount || 1 }).map(
        (_, index) => `$${i * (colCount || 1) + index + 1}`,
      ),
    )
    .join('),(') +
  ')';
