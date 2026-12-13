/** A real id: not empty and not the all-zero UUID the API sends for "none". */
export function hasId(id: string | null | undefined): boolean {
  return !!id && !/^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(id);
}
