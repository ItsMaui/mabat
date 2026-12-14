import { ApiError } from "./api";
import { he } from "./he";

export interface FieldError {
  field: string | null;
  message: string;
}

/** Turn an API error into a Hebrew message, and the form field it belongs to (if any). */
export function describeError(err: unknown): FieldError {
  if (err instanceof ApiError) {
    const d = err.detail as { code?: string; field?: string | null } | { loc: string[] }[] | string;
    if (Array.isArray(d)) {
      // FastAPI/pydantic validation error
      const loc = d[0]?.loc ?? [];
      return { field: loc.length > 1 ? String(loc[loc.length - 1]) : null, message: he.errors.validation };
    }
    if (d && typeof d === "object" && "code" in d && d.code) {
      return { field: d.field ?? null, message: he.errors[d.code] ?? he.errors.unknown };
    }
    if (err.status >= 500) return { field: null, message: he.common.serverError };
  }
  return { field: null, message: he.errors.unknown };
}
