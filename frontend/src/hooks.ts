import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, patch, post, type LockStatus, type Row } from "./api";

/** Full list of a descriptor table (lists are small; filtering is client-side). */
export function useList<T>(path: string) {
  return useQuery({ queryKey: ["list", path], queryFn: () => api<T[]>(path) });
}

/** Options for a Select from a list; inactive rows are hidden unless currently selected. */
export function toOptions<T extends Row>(rows: T[] | undefined, label: (r: T) => string, keep?: string | null) {
  return (rows ?? [])
    .filter((r) => r.is_active || r.id === keep)
    .map((r) => ({ value: r.id, label: label(r) + (r.is_active ? "" : " (מושבת)") }));
}

export function useSave<T extends Row>(path: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, body }: { id?: string; body: Record<string, unknown> }) =>
      id ? patch<T>(`${path}/${id}`, body) : post<T>(path, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["list"] });
      qc.invalidateQueries({ queryKey: ["history"] });
    },
  });
}

/** Handover lock state; polled so every screen notices the lock within half a minute. */
export function useLockStatus() {
  return useQuery({
    queryKey: ["handovers", "status"],
    queryFn: () => api<LockStatus>("/handovers/status"),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
}
