import { useState } from "react";
import { Button, Tooltip } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { IconFileSpreadsheet } from "@tabler/icons-react";
import { exportXlsx, type XCol } from "../export";
import { he } from "../he";

/** "Excel" button: exports the rows as they are shown (after search and filters). */
export function ExportButton<T>({ name, cols, rows }: { name: string; cols: XCol<T>[]; rows: T[] | undefined }) {
  const [busy, setBusy] = useState(false);
  const n = rows?.length ?? 0;
  return (
    <Tooltip label={he.export.hint(n)}>
      <Button
        variant="default"
        leftSection={<IconFileSpreadsheet size={18} />}
        loading={busy}
        disabled={!n}
        onClick={async () => {
          setBusy(true);
          try {
            await exportXlsx(name, cols, rows ?? []);
          } catch {
            notifications.show({ color: "red", message: he.export.failed });
          } finally {
            setBusy(false);
          }
        }}
      >
        {he.export.button}
      </Button>
    </Tooltip>
  );
}
