import { Tooltip } from "@mantine/core";
import { IconEye } from "@tabler/icons-react";
import { useCan } from "../auth";
import { he } from "../he";
import classes from "./TopBar.module.css";

/** Tells a viewer, on every screen, why nothing can be changed (spec 4.9). */
export function ReadOnlyBadge() {
  const can = useCan();
  if (!can.role || can.edit) return null;
  return (
    <Tooltip label={he.topbar.readOnlyHint} multiline w={260} withArrow>
      <span className={classes.readOnly}>
        <IconEye size={15} />
        {he.topbar.readOnly}
      </span>
    </Tooltip>
  );
}
