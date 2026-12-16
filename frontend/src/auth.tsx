import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Center, Loader } from "@mantine/core";
import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { api, ApiError, post, type Me } from "./api";

export function useMe() {
  return useQuery({
    queryKey: ["me"],
    queryFn: async () => {
      try {
        return await api<Me>("/auth/me");
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 60_000,
  });
}

export type Role = "viewer" | "editor" | "approver" | "admin";
const RANK: Record<Role, number> = { viewer: 0, editor: 1, approver: 2, admin: 3 };

/** What the signed-in user's role allows (the API enforces the same; spec 4.9). */
export function useCan() {
  const { data: me } = useMe();
  const rank = me ? RANK[me.role] : -1;
  return { edit: rank >= RANK.editor, approve: rank >= RANK.approver, admin: rank >= RANK.admin, role: me?.role };
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { username: string; password: string }) => post<Me>("/auth/login", body),
    onSuccess: (me) => {
      qc.clear();
      qc.setQueryData(["me"], me);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => post<void>("/auth/logout"),
    onSuccess: () => {
      qc.clear();
      qc.setQueryData(["me"], null);
    },
  });
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { data: me, isLoading } = useMe();
  const location = useLocation();
  if (isLoading)
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  if (!me) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}
