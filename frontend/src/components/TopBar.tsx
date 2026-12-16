import { ActionIcon, Image, Menu, Tooltip } from "@mantine/core";
import { Link } from "react-router-dom";
import { IconCheck, IconDeviceTv, IconMoon, IconSun, IconSunMoon } from "@tabler/icons-react";
import { useAppearance, type Appearance } from "../dayNight";
import { he } from "../he";
import { AlertsMenu } from "./AlertsMenu";
import { BrandMark } from "./BrandMark";
import { CurrentShift } from "./CurrentShift";
import { GlobalSearch } from "./GlobalSearch";
import { LiveClock } from "./LiveClock";
import { SettingsMenu } from "./SettingsMenu";
import { ReadOnlyBadge } from "./ReadOnlyBadge";
import { UserMenu } from "./UserMenu";
import classes from "./TopBar.module.css";

const LOGOS = [
  { src: "/assets/logos/tikshuv-pzn.svg", alt: he.logos.tikshuvPzn },
  { src: "/assets/logos/matkap-north.svg", alt: he.logos.matkapNorth },
  { src: "/assets/logos/pzn.svg", alt: he.logos.pzn },
];

export function TopBar() {
  return (
    <div className={classes.bar}>
      <div className={classes.brand}>
        <BrandMark size={30} />
        <div>
          <div className={classes.name}>{he.app.name}</div>
          <div className={classes.tagline}>{he.app.tagline}</div>
        </div>
      </div>
      <span className={classes.sep} />
      <div className={classes.logos}>
        {LOGOS.map((l) => (
          <Tooltip key={l.src} label={l.alt}>
            <Image src={l.src} alt={l.alt} w={30} h={30} />
          </Tooltip>
        ))}
      </div>

      <div className={classes.end}>
        <GlobalSearch />
        <LiveClock />
        <CurrentShift />
        <div className={classes.tools}>
          <AlertsMenu />
          <AppearanceMenu />
          <Tooltip label={he.wall.open}>
            <ActionIcon component={Link} to="/wall" variant="subtle" size="lg" className={classes.tool} aria-label={he.wall.open}>
              <IconDeviceTv size={20} stroke={1.7} />
            </ActionIcon>
          </Tooltip>
          <SettingsMenu />
          <ReadOnlyBadge />
        </div>
        <UserMenu />
      </div>
    </div>
  );
}

const APPEARANCES: { value: Appearance; label: string; icon: typeof IconSun }[] = [
  { value: "auto", label: he.topbar.appearanceAuto, icon: IconSunMoon },
  { value: "light", label: he.topbar.appearanceLight, icon: IconSun },
  { value: "dark", label: he.topbar.appearanceDark, icon: IconMoon },
];

function AppearanceMenu() {
  const { appearance, setAppearance } = useAppearance();
  const Current = APPEARANCES.find((a) => a.value === appearance)!.icon;
  return (
    <Menu position="bottom-end" withArrow>
      <Menu.Target>
        <Tooltip label={he.topbar.appearance}>
          <ActionIcon variant="subtle" size="lg" className={classes.tool} aria-label={he.topbar.appearance}>
            <Current size={20} stroke={1.7} />
          </ActionIcon>
        </Tooltip>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{he.topbar.appearance}</Menu.Label>
        {APPEARANCES.map((a) => (
          <Menu.Item
            key={a.value}
            leftSection={<a.icon size={16} />}
            rightSection={appearance === a.value ? <IconCheck size={14} /> : null}
            onClick={() => setAppearance(a.value)}
          >
            {a.label}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
