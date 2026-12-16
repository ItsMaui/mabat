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
      // a custom validator raises ValueError("<code>"): pydantic reports "Value error, <code>"
      const code = /^Value error, (\w+)$/.exec((d[0] as { msg?: string })?.msg ?? "")?.[1];
      const message = (code && he.errors[code]) || he.errors.validation;
      return { field: loc.length > 1 ? String(loc[loc.length - 1]) : null, message };
    }
    if (d && typeof d === "object" && "code" in d && d.code) {
      const params = (d as { params?: Record<string, string> }).params ?? {};
      const template = he.errors[d.code] ?? he.errors.unknown;
      const message = template.replace(/\{(\w+)\}/g, (_, k: string) => params[k] ?? "");
      return { field: d.field ?? null, message };
    }
    if (err.status >= 500) return { field: null, message: he.common.serverError };
  }
  return { field: null, message: he.errors.unknown };
}
