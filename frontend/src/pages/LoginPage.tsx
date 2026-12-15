import { useState, type FormEvent } from "react";
import { Alert, Button, Image, Paper, PasswordInput, Stack, Text, TextInput, Title } from "@mantine/core";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ApiError } from "../api";
import { useLogin, useMe } from "../auth";
import { BrandMark } from "../components/BrandMark";
import { LiveClock } from "../components/LiveClock";
import { he } from "../he";
import classes from "./LoginPage.module.css";

const LOGOS = [
  { src: "/assets/logos/tikshuv-pzn.svg", alt: he.logos.tikshuvPzn },
  { src: "/assets/logos/matkap-north.svg", alt: he.logos.matkapNorth },
  { src: "/assets/logos/pzn.svg", alt: he.logos.pzn },
];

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
    <div className={classes.page}>
      <div className={classes.brand}>
        <BrandMark size={56} />
        <div className={classes.name}>{he.app.name}</div>
        <div className={classes.tagline}>{he.app.tagline}</div>
        <div className={classes.clock}>
          <LiveClock />
        </div>
      </div>
      <Paper className={classes.card} p={32} w={400}>
        <form onSubmit={submit}>
          <Stack>
            <Title order={3}>{state.switching ? he.login.switchTitle : he.login.title}</Title>
            {error && <Alert color="red">{error}</Alert>}
            <TextInput
              label={he.login.username}
              value={username}
              onChange={(e) => setUsername(e.currentTarget.value)}
              autoComplete="username"
              autoFocus
              required
              dir="ltr"
              size="md"
            />
            <PasswordInput
              label={he.login.password}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              autoComplete="current-password"
              required
              dir="ltr"
              size="md"
            />
            <Button type="submit" loading={login.isPending} fullWidth size="md" mt="xs">
              {he.login.submit}
            </Button>
          </Stack>
        </form>
      </Paper>
      <div className={classes.logos}>
        {LOGOS.map((l) => (
          <Image key={l.src} src={l.src} alt={l.alt} w={36} h={36} />
        ))}
        <Text size="xs" c="var(--mb-bar-muted)">
          {LOGOS.map((l) => l.alt).join(" · ")}
        </Text>
      </div>
    </div>
  );
}
