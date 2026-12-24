/** Expected failures are returned. Only bugs and outages are thrown. */
export type Result<Value = object, Problem extends string = string> =
  | ({ ok: true } & Value)
  | { ok: false; error: Problem };
