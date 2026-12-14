import { Anchor, Paper, Title } from "@mantine/core";
import { Link } from "react-router-dom";
import { he } from "../he";

export function NotFoundPage() {
  return (
    <Paper p="xl" withBorder>
      <Title order={3} mb="md">
        {he.common.notFound}
      </Title>
      <Anchor component={Link} to="/">
        {he.common.backHome}
      </Anchor>
    </Paper>
  );
}
