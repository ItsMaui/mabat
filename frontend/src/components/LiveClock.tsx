import { useEffect, useState } from "react";
import { Stack, Text } from "@mantine/core";
import { fmtDate, fmtTimeSec, fmtWeekday } from "../format";

export function LiveClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return (
    <Stack gap={0} align="center">
      <Text fw={700} size="xl" className="tabular" lh={1.1}>
        {fmtTimeSec(now)}
      </Text>
      <Text size="xs" c="dimmed">
        {fmtWeekday(now)} <span className="tabular">{fmtDate(now)}</span>
      </Text>
    </Stack>
  );
}
