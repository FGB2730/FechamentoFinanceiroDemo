/**
 * Pure pagination helper for the receivables table.
 *
 * MANDATORY order: filtering must happen BEFORE calling this helper.
 * This function only slices an already-filtered array — it never filters.
 *
 * @param rows     - pre-filtered array (all matching rows, any length)
 * @param page     - 1-based current page (clamped internally; never crashes)
 * @param pageSize - number of rows per page (must be ≥ 1)
 */
export interface PaginationResult<T> {
  pageRows: T[];
  totalPages: number;
  /** 1-based index of the first row on this page; 0 when rows is empty */
  startIndex: number;
  /** 1-based index of the last row on this page; 0 when rows is empty */
  endIndex: number;
  /** The clamped, safe page number actually used */
  currentPage: number;
}

export function paginateRows<T>(
  rows: T[],
  page: number,
  pageSize: number,
): PaginationResult<T> {
  if (rows.length === 0) {
    return { pageRows: [], totalPages: 0, startIndex: 0, endIndex: 0, currentPage: 1 };
  }
  const size = Math.max(1, pageSize);
  const totalPages = Math.ceil(rows.length / size);
  const currentPage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (currentPage - 1) * size + 1;
  const endIndex = Math.min(currentPage * size, rows.length);
  const pageRows = rows.slice(startIndex - 1, endIndex);
  return { pageRows, totalPages, startIndex, endIndex, currentPage };
}
