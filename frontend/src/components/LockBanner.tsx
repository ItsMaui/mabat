import { Button } from "@mantine/core";
import { IconLock } from "@tabler/icons-react";
import { Link, useLocation } from "react-router-dom";
import { fmtTime } from "../format";
import { he } from "../he";
import { useLockStatus } from "../hooks";
import classes from "./LockBanner.module.css";

/** While a handover locks the system, every screen says so and points to the handover screen. */
export function LockBanner() {
  const { data } = useLockStatus();
  const { pathname } = useLocation();
  if (!data?.locked) return null;
  return (
    <div className={classes.banner} role="status">
      <IconLock size={20} />
      <span className={classes.text}>{he.handover.banner}</span>
      {data.lock_ends_at && <span className={classes.release}>{he.handover.bannerRelease(fmtTime(data.lock_ends_at))}</span>}
      {pathname !== "/handover" && (
        <Button component={Link} to="/handover" size="xs" color="sun" variant="filled" className={classes.go}>
          {he.handover.bannerGo}
        </Button>
      )}
    </div>
  );
}
