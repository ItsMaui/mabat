import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ActionIcon, Checkbox, Popover, SegmentedControl, Stack, Text, Tooltip } from "@mantine/core";
import { useHotkeys, useIdle } from "@mantine/hooks";
import { useQuery } from "@tanstack/react-query";
import {
  IconArrowLeft,
  IconChevronLeft,
  IconChevronRight,
  IconCircleCheck,
  IconMaximize,
  IconMinimize,
  IconPlayerPause,
  IconPlayerPlay,
  IconSettings,
} from "@tabler/icons-react";
import { api, post, type AlertsResponse } from "../../api";
import { ALERT_ICONS, alertWhen } from "../../components/AlertsMenu";
import { BrandMark } from "../../components/BrandMark";
import { CurrentShift } from "../../components/CurrentShift";
import { ErrorBoundary } from "../../components/ErrorBoundary";
import { LiveClock } from "../../components/LiveClock";
import { LockBanner } from "../../components/LockBanner";
import { he } from "../../he";
import { DashboardPage } from "../dashboard/DashboardPage";
import { MapPage } from "../map/MapPage";
import classes from "./Wall.module.css";

const T = he.wall;
type ScreenId = "dashboard" | "map" | "alerts";
const SCREENS: { id: ScreenId; render: () => JSX.Element }[] = [
  { id: "dashboard", render: () => <DashboardPage /> },
  { id: "map", render: () => <MapPage wall /> },
  { id: "alerts", render: () => <AlertsScreen /> },
];
const SECONDS = [30, 60, 120, 300];
const SCALES = [1, 1.25, 1.5];

interface WallSettings {
  screens: ScreenId[];
  seconds: number;
  scale: number;
}
const KEY = "mabat-wall";
const DEFAULTS: WallSettings = { screens: ["dashboard", "map", "alerts"], seconds: 60, scale: 1 };

function readSettings(): WallSettings {
  try {
    const s = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<WallSettings>) };
    s.screens = s.screens.filter((id) => SCREENS.some((x) => x.id === id));
    return s.screens.length ? s : { ...s, screens: DEFAULTS.screens };
  } catch {
    return DEFAULTS;
  }
}

/** Wall display (מסך קיר): full screen, no menus, rotates between the overview, the map and the alerts. */
export function WallPage() {
  const [settings, setSettingsState] = useState(readSettings);
  const setSettings = (s: WallSettings) => {
    setSettingsState(s);
    localStorage.setItem(KEY, JSON.stringify(s));
  };
  const screens = SCREENS.filter((s) => settings.screens.includes(s.id));
  const [index, setIndex] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const idle = useIdle(4000, { initialState: false });
  const fullscreen = useFullscreen();
  const current = screens[index % screens.length];

  const go = useCallback(
    (step: number) => {
      setIndex((i) => (i + step + screens.length) % screens.length);
      setElapsed(0);
    },
    [screens.length],
  );

  // rotation: one tick a second while not paused (one screen only: nothing to rotate)
  useEffect(() => {
    if (paused || screens.length < 2) return;
    const t = setInterval(() => setElapsed((e) => e + 1), 1000);
    return () => clearInterval(t);
  }, [paused, screens.length]);
  useEffect(() => {
    if (elapsed >= settings.seconds) go(1);
  }, [elapsed, settings.seconds, go]);

  // keep the session alive while the wall runs (the token lasts 14 h)
  useEffect(() => {
    const t = setInterval(() => void post("/auth/refresh").catch(() => undefined), 60 * 60_000);
    return () => clearInterval(t);
  }, []);

  useHotkeys([
    ["space", () => setPaused((p) => !p)],
    ["ArrowLeft", () => go(1)],   // RTL: left = forward
    ["ArrowRight", () => go(-1)],
    ["F", () => fullscreen.toggle()],
  ]);

  return (
    <div className={classes.wall} data-idle={idle || undefined}>
      <header className={classes.bar}>
        <div className={classes.brand}>
          <BrandMark size={28} />
          <span className={classes.name}>{he.app.name}</span>
        </div>
        <nav className={classes.tabs} aria-label={T.screens}>
          {screens.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className={classes.tab}
              data-active={i === index % screens.length || undefined}
              aria-current={i === index % screens.length ? "page" : undefined}
              onClick={() => {
                setIndex(i);
                setElapsed(0);
              }}
            >
              {T.screen[s.id]}
              {i === index % screens.length && screens.length > 1 && (
                <span
                  className={classes.progress}
                  style={{ transform: `scaleX(${Math.min(1, elapsed / settings.seconds)})` }}
                  aria-hidden
                />
              )}
            </button>
          ))}
        </nav>
        <div className={classes.end}>
          <CurrentShift />
          <LiveClock />
          <div className={classes.controls}>
            {screens.length > 1 && (
              <>
                <Tooltip label={T.prev}>
                  <ActionIcon variant="subtle" size="lg" className={classes.tool} onClick={() => go(-1)} aria-label={T.prev}>
                    <IconChevronRight size={20} />
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={paused ? T.play : T.pause}>
                  <ActionIcon variant="subtle" size="lg" className={classes.tool} onClick={() => setPaused((p) => !p)}
                              aria-label={paused ? T.play : T.pause} aria-pressed={paused}>
                    {paused ? <IconPlayerPlay size={20} /> : <IconPlayerPause size={20} />}
                  </ActionIcon>
                </Tooltip>
                <Tooltip label={T.next}>
                  <ActionIcon variant="subtle" size="lg" className={classes.tool} onClick={() => go(1)} aria-label={T.next}>
                    <IconChevronLeft size={20} />
                  </ActionIcon>
                </Tooltip>
              </>
            )}
            <SettingsMenu settings={settings} onChange={(s) => {
              setSettings(s);
              setIndex(0);
              setElapsed(0);
            }} />
            {fullscreen.supported && (
              <Tooltip label={fullscreen.active ? T.exitFullscreen : T.fullscreen}>
                <ActionIcon variant="subtle" size="lg" className={classes.tool} onClick={fullscreen.toggle}
                            aria-label={fullscreen.active ? T.exitFullscreen : T.fullscreen}>
                  {fullscreen.active ? <IconMinimize size={20} /> : <IconMaximize size={20} />}
                </ActionIcon>
              </Tooltip>
            )}
            <Tooltip label={T.exit}>
              <ActionIcon component={Link} to="/" variant="subtle" size="lg" className={classes.tool} aria-label={T.exit}>
                <IconArrowLeft size={20} />
              </ActionIcon>
            </Tooltip>
          </div>
        </div>
      </header>
      <main className={classes.main}>
        <LockBanner />
        <div className={classes.screen} style={{ zoom: settings.scale }} data-screen={current.id}>
          <ErrorBoundary key={current.id}>{current.render()}</ErrorBoundary>
        </div>
      </main>
      {paused && <div className={classes.paused} role="status">{T.pausedNote}</div>}
    </div>
  );
}

function SettingsMenu({ settings, onChange }: { settings: WallSettings; onChange: (s: WallSettings) => void }) {
  const toggle = (id: ScreenId, on: boolean) => {
    const screens = SCREENS.map((s) => s.id).filter((x) => (x === id ? on : settings.screens.includes(x)));
    if (screens.length) onChange({ ...settings, screens });
  };
  return (
    <Popover position="bottom-end" width={290} shadow="md" withArrow>
      <Popover.Target>
        <Tooltip label={T.settings}>
          <ActionIcon variant="subtle" size="lg" className={classes.tool} aria-label={T.settings}>
            <IconSettings size={20} />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown>
        <Stack gap="md">
          <Stack gap={6}>
            <Text size="sm" fw={600}>{T.screens}</Text>
            {SCREENS.map((s) => (
              <Checkbox
                key={s.id}
                label={T.screen[s.id]}
                checked={settings.screens.includes(s.id)}
                disabled={settings.screens.length === 1 && settings.screens.includes(s.id)}
                onChange={(e) => toggle(s.id, e.currentTarget.checked)}
              />
            ))}
          </Stack>
          <Stack gap={6}>
            <Text size="sm" fw={600}>{T.every}</Text>
            <SegmentedControl
              size="xs"
              value={String(settings.seconds)}
              onChange={(v) => onChange({ ...settings, seconds: Number(v) })}
              data={SECONDS.map((n) => ({ value: String(n), label: T.seconds(n) }))}
            />
          </Stack>
          <Stack gap={6}>
            <Text size="sm" fw={600}>{T.scale}</Text>
            <SegmentedControl
              size="xs"
              value={String(settings.scale)}
              onChange={(v) => onChange({ ...settings, scale: Number(v) })}
              data={SCALES.map((n) => ({ value: String(n), label: `${Math.round(n * 100)}%` }))}
            />
          </Stack>
          <Text size="xs" c="dimmed">{T.keys}</Text>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}

function useFullscreen() {
  const [active, setActive] = useState(() => Boolean(document.fullscreenElement));
  useEffect(() => {
    const on = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  };
  return { active, toggle, supported: Boolean(document.documentElement.requestFullscreen) };
}

/** The live alerts, large, for reading across the room. */
function AlertsScreen() {
  const { data } = useQuery({
    queryKey: ["alerts"],
    queryFn: () => api<AlertsResponse>("/alerts"),
    refetchInterval: 60_000,
  });
  const now = Date.now();
  if (!data) return null;
  const alerts = data.alerts;
  const danger = alerts.filter((a) => a.severity === "danger").length;
  return (
    <section className={classes.alerts} aria-label={T.screen.alerts}>
      <h2 className={classes.alertsTitle}>
        {T.screen.alerts}
        {alerts.length > 0 && (
          <span className={classes.alertsCount}>
            {T.alertsCount(alerts.length)}
            {danger > 0 && <span className={classes.dangerCount}>{T.dangerCount(danger)}</span>}
          </span>
        )}
      </h2>
      {!alerts.length ? (
        <div className={classes.allClear}>
          <IconCircleCheck size={64} stroke={1.4} />
          {he.alerts.empty}
        </div>
      ) : (
        <div className={classes.alertGrid}>
          {alerts.map((a) => {
            const Icon = ALERT_ICONS[a.kind];
            return (
              <article key={a.id} className={classes.alert} data-severity={a.severity}>
                <span className={classes.alertIcon}>
                  <Icon size={26} stroke={1.7} />
                </span>
                <div className={classes.alertBody}>
                  <span className={classes.alertKind}>{he.alerts.kinds[a.kind]}</span>
                  <span className={classes.alertWhat}>{a.title}</span>
                  {a.detail && <span className={classes.alertDetail}>{a.detail}</span>}
                  <span className={`${classes.alertWhen} tabular`}>{alertWhen(a, now)}</span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
