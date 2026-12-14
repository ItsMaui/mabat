export class ApiError extends Error {
  constructor(public status: number, public detail: unknown) {
    super(typeof detail === "string" ? detail : `HTTP ${status}`);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...init,
    headers: { "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  if (!res.ok) {
    let detail: unknown = res.statusText;
    try {
      detail = (await res.json()).detail;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, detail);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

export const post = <T>(path: string, body?: unknown) =>
  api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

// ---- types (mirror backend/app/schemas.py) ----
export interface PersonBrief {
  id: string;
  full_name: string;
  rank: string;
  photo_url: string | null;
}
export interface Me {
  id: string;
  username: string;
  is_admin: boolean;
  person: PersonBrief;
}
export interface Shift {
  id: string;
  type_name: string;
  scheme_name: string;
  starts_at: string;
  ends_at: string;
  operators: PersonBrief[];
}
export interface CurrentShifts {
  current: Shift[];
  next: Shift[];
}
