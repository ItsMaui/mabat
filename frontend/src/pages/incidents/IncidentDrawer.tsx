import { useState } from "react";
import { Alert, Button, Center, Drawer, Group, Loader, Menu, Stack, Tabs, Text, Textarea, Title } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconCheck, IconChevronDown, IconEdit, IconLock, IconMessage2, IconRotate } from "@tabler/icons-react";
import { api, post, type Incident, type IncidentDetail, type IncidentStatus } from "../../api";
import { HistoryTab } from "../../components/entity/HistoryTab";
import { describeError } from "../../errors";
import { fmtDateTime } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import works from "../works/Works.module.css";
import classes from "./Incidents.module.css";
import { IncidentBadge, OPEN_STATUSES, Subject, elapsed, shortWhen } from "./shared";

export function IncidentDrawer({
  incidentId,
  onClose,
  onEdit,
}: {
  incidentId: string | null;
  onClose: () => void;
  onEdit: (i: Incident) => void;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ["incidents", "one", incidentId],
    queryFn: () => api<IncidentDetail>(`/incidents/${incidentId}`),
    enabled: Boolean(incidentId),
  });
  return (
    <Drawer
      opened={Boolean(incidentId)}
      onClose={onClose}
      position="left"
      size={620}
      title={
        data ? (
          <Group gap="sm">
            <Title order={3} fz={20}>
              {he.incidents.single}
            </Title>
            <IncidentBadge status={data.status} />
          </Group>
        ) : null
      }
    >
      {isLoading || !data ? (
        <Center p="xl">
          <Loader />
        </Center>
      ) : (
        <Details incident={data} onEdit={() => onEdit(data)} />
      )}
    </Drawer>
  );
}

function useIncidentMutation<V>(id: string, fn: (v: V) => Promise<IncidentDetail>, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (d) => {
      qc.setQueryData(["incidents", "one", id], d);
      qc.invalidateQueries({ queryKey: ["incidents", "list"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      notifications.show({ color: "teal", message });
    },
    onError: (e) => notifications.show({ color: "red", message: describeError(e).message }),
  });
}

function Details({ incident: i, onEdit }: { incident: IncidentDetail; onEdit: () => void }) {
  const can = useCan();
  const closed = i.status === "closed";
  const setStatus = useIncidentMutation(
    i.id,
    (v: { status: IncidentStatus; note?: string }) => post<IncidentDetail>(`/incidents/${i.id}/status`, v),
    he.incidents.statusChanged,
  );
  const close = () => {
    let note = "";
    modals.openConfirmModal({
      title: he.incidents.actions.closed,
      children: (
        <Stack gap="sm">
          <Text size="sm">{he.incidents.closeConfirm}</Text>
          <Textarea
            autosize
            minRows={2}
            data-autofocus
            placeholder={he.incidents.closeNote}
            onChange={(e) => (note = e.currentTarget.value)}
          />
        </Stack>
      ),
      labels: { confirm: he.incidents.actions.closed, cancel: he.common.cancel },
      onConfirm: () => setStatus.mutate({ status: "closed", note }),
    });
  };
  const others = OPEN_STATUSES.filter((s) => s !== i.status && s !== "open");

  return (
    <Stack gap="md">
      {can.edit && (
        <Group gap="xs">
          {closed ? (
            <Button
              leftSection={<IconRotate size={16} />}
              loading={setStatus.isPending}
              onClick={() => setStatus.mutate({ status: "open" })}
            >
              {he.incidents.actions.open}
            </Button>
          ) : (
            <>
              <Button color="teal" leftSection={<IconCheck size={16} />} onClick={close}>
                {he.incidents.actions.closed}
              </Button>
              <Menu position="bottom-start">
                <Menu.Target>
                  <Button variant="default" rightSection={<IconChevronDown size={14} />} loading={setStatus.isPending}>
                    {he.incidents.filters.status}
                  </Button>
                </Menu.Target>
                <Menu.Dropdown>
                  {others.map((s) => (
                    <Menu.Item key={s} onClick={() => setStatus.mutate({ status: s })}>
                      {he.incidents.actions[s]}
                    </Menu.Item>
                  ))}
                  {i.status !== "open" && (
                    <Menu.Item onClick={() => setStatus.mutate({ status: "open" })}>{he.incidents.status.open}</Menu.Item>
                  )}
                </Menu.Dropdown>
              </Menu>
              <Button variant="default" leftSection={<IconEdit size={16} />} onClick={onEdit}>
                {he.common.edit}
              </Button>
            </>
          )}
        </Group>
      )}

      <Tabs defaultValue="details">
        <Tabs.List mb="md">
          <Tabs.Tab value="details">{he.common.details}</Tabs.Tab>
          <Tabs.Tab value="history">{he.common.history}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="details">
          <Stack gap="md">
            <div className={works.section}>
              <Text fz={17} fw={600} style={{ whiteSpace: "pre-wrap" }}>
                {i.description}
              </Text>
              <div className={works.facts} style={{ marginTop: 14 }}>
                <Fact label={`${he.incidents.site} / ${he.incidents.equipment}`} value={<Subject incident={i} />} />
                <Fact
                  label={he.incidents.openedAt}
                  value={
                    <>
                      <span className="tabular">{fmtDateTime(i.opened_at)}</span>
                      {i.opened_by_name && (
                        <Text size="xs" c="dimmed" fw={400}>
                          {i.opened_by_name}
                        </Text>
                      )}
                    </>
                  }
                />
                <Fact
                  label={closed ? he.incidents.closedAt : he.incidents.age}
                  value={
                    closed ? (
                      <>
                        <span className="tabular">{fmtDateTime(i.closed_at!)}</span>
                        <Text size="xs" c="dimmed" fw={400}>
                          {he.incidents.tookFor(elapsed(i.opened_at, i.closed_at))}
                        </Text>
                      </>
                    ) : (
                      elapsed(i.opened_at)
                    )
                  }
                />
              </div>
            </div>

            <div className={works.section}>
              <div className={works.sectionTitle}>
                <IconMessage2 size={17} />
                {he.incidents.thread}
              </div>
              <Thread incident={i} />
              {closed ? (
                <Alert variant="light" color="gray" icon={<IconLock size={16} />} mt="sm">
                  {he.incidents.closedLocked}
                </Alert>
              ) : (
                can.edit && <Composer incidentId={i.id} />
              )}
            </div>
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="history">
          <HistoryTab entityType="incidents" entityId={i.id} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className={works.factLabel}>{label}</div>
      <div className={works.factValue}>{value}</div>
    </div>
  );
}

type Item =
  | { kind: "opened"; at: string; by: string | null }
  | { kind: "update"; at: string; by: string | null; body: string }
  | { kind: "status"; at: string; by: string | null; old: IncidentStatus | null; new: IncidentStatus };

/** Opening, free-text updates and status changes, oldest first. */
function Thread({ incident: i }: { incident: IncidentDetail }) {
  const items: Item[] = [
    { kind: "opened", at: i.opened_at, by: i.opened_by_name },
    ...i.updates.map((u): Item => ({ kind: "update", at: u.created_at, by: u.author_name, body: u.body })),
    ...i.status_events.map((e): Item => ({ kind: "status", at: e.at, by: e.author_name, old: e.old, new: e.new })),
  ];
  // same instant (status change posted with a note): the status line goes first
  const rank = { opened: 0, status: 1, update: 2 };
  items.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || rank[a.kind] - rank[b.kind]);
  return (
    <div className={classes.thread}>
      {items.map((it, n) => (
        <div key={n} className={classes.event}>
          <span className={classes.dot} data-kind={it.kind} />
          <div className={classes.meta}>
            <span className="tabular">{shortWhen(it.at)}</span>
            {it.by && ` · ${it.by}`}
          </div>
          {it.kind === "opened" && <div className={classes.statusLine}>{he.incidents.opened(it.by ?? he.history.system_user)}</div>}
          {it.kind === "status" && (
            <div className={classes.statusLine}>
              {he.incidents.statusFromTo(
                it.old ? he.incidents.status[it.old] : "—",
                he.incidents.status[it.new],
              )}
            </div>
          )}
          {it.kind === "update" && <div className={classes.bubble}>{it.body}</div>}
        </div>
      ))}
    </div>
  );
}

function Composer({ incidentId }: { incidentId: string }) {
  const [body, setBody] = useState("");
  const add = useIncidentMutation(
    incidentId,
    (b: string) => post<IncidentDetail>(`/incidents/${incidentId}/updates`, { body: b }),
    he.incidents.updateAdded,
  );
  const submit = () => body.trim() && add.mutate(body.trim(), { onSuccess: () => setBody("") });
  return (
    <div className={classes.composer}>
      <Textarea
        aria-label={he.incidents.addUpdate}
        placeholder={he.incidents.updatePlaceholder}
        autosize
        minRows={2}
        maxRows={8}
        maxLength={4000}
        value={body}
        onChange={(e) => setBody(e.currentTarget.value)}
        onKeyDown={(e) => (e.ctrlKey || e.metaKey) && e.key === "Enter" && submit()}
      />
      <Group justify="space-between">
        <Text size="xs" c="dimmed">
          Ctrl+Enter
        </Text>
        <Button size="sm" onClick={submit} loading={add.isPending} disabled={!body.trim()}>
          {he.incidents.addUpdate}
        </Button>
      </Group>
    </div>
  );
}
