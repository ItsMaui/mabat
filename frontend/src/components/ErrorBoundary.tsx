import { Component, type ReactNode } from "react";
import { Alert, Button, Group, Text } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { he } from "../he";

/** A screen that crashes shows a message inside the shell (top bar and navigation keep working)
 *  instead of an empty page. Keyed by route in AppLayout, so moving to another screen resets it. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error); // eslint-disable-line no-console
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <Alert color="red" variant="light" icon={<IconAlertTriangle size={20} />} title={he.crash.title} maw={640}>
        <Text size="sm">{he.crash.body}</Text>
        <Group mt="md">
          <Button size="xs" variant="light" color="red" onClick={() => this.setState({ error: null })}>
            {he.crash.retry}
          </Button>
          <Button size="xs" variant="subtle" color="gray" onClick={() => window.location.reload()}>
            {he.crash.reload}
          </Button>
        </Group>
      </Alert>
    );
  }
}
