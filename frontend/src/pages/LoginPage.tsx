import { useState, type FormEvent } from "react";
import { Alert, Button, Center, Image, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api";
import { useLogin, useMe } from "../auth";
import { he } from "../he";

export function LoginPage() {
  const { data: me } = useMe();
  const login = useLogin();
  const navigate = useNavigate();
  const location = useLocation();
  const state = (location.state ?? {}) as { from?: string; switching?: boolean };
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  if (me && !login.isPending) return <Navigate to={state.from ?? "/"} replace />;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate({ username, password }, { onSuccess: () => navigate(state.from ?? "/", { replace: true }) });
  };

  const error =
    login.error && (login.error instanceof ApiError && login.error.status === 401 ? he.login.invalid : he.login.error);

  return (
    <Center mih="100vh" bg="gray.1">
      <Paper withBorder shadow="sm" p="xl" w={380}>
        <form onSubmit={submit}>
          <Stack>
            <Stack gap={4} align="center">
              <Image src="/assets/logos/mabat.svg" alt={he.app.name} w={64} h={64} />
              <Title order={1}>{he.app.name}</Title>
              <Text size="sm" c="dimmed" ta="center">
                {he.app.tagline}
              </Text>
            </Stack>
            <Title order={4} ta="center">
              {state.switching ? he.login.switchTitle : he.login.title}
            </Title>
            {error && <Alert color="red">{error}</Alert>}
            <TextInput
              label={he.login.username}
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
              autoComplete="username"
              autoFocus
              required
              dir="ltr"
            />
            <PasswordInput
              label={he.login.password}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              autoComplete="current-password"
              required
              dir="ltr"
            />
            <Button type="submit" loading={login.isPending} fullWidth>
              {he.login.submit}
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
