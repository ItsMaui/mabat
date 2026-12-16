import { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Center,
  Drawer,
  Group,
  Loader,
  SegmentedControl,
  Stack,
  Tabs,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconBolt,
  IconChecklist,
  IconEdit,
  IconMapPin,
  IconStairsUp,
} from "@tabler/icons-react";
import { api, patch, post, type ApprovalStatus, type Work, type WorkApproval, type WorkStatus } from "../../api";
import { HistoryTab } from "../../components/entity/HistoryTab";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { describeError } from "../../errors";
import { fmtDateTime, fmtDayShort, fmtTime, localParts } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import { StatusBadge, crossesMidnight, dateRange, hhmm, reasonText } from "./shared";
import classes from "./Works.module.css";

// Buttons offered per status (mirrors backend app/works.py TRANSITIONS); the first is the main action.
const NEXT: Record<WorkStatus, WorkStatus[]> = {
  draft: ["pending_approval", "cancelled"],
  pending_approval: ["draft", "cancelled"],
  approved: ["in_progress", "cancelled"],
  in_progress: ["done", "cancelled"],
  done: [],
  cancelled: [],
};
const EDITABLE: WorkStatus[] = ["draft", "pending_approval", "approved"];

export function WorkDrawer({
  workId,
  onClose,
  onEdit,
}: {
  workId: string | null;
  onClose: () => void;
  onEdit: (w: Work) => void;
}) {
  const { data: work, isLoading } = useQuery({
    queryKey: ["works", "one", workId],
    queryFn: () => api<Work>(`/works/${workId}`),
    enabled: Boolean(workId),
  });
  return (
    <Drawer
      opened={Boolean(workId)}
      onClose={onClose}
      position="left"
      size={640}
      title={
        work ? (
          <Group gap="sm">
            <Title order={3} fz={20}>
              {work.purpose}
            </Title>
            <StatusBadge status={work.status} />
          </Group>
        ) : null
      }
    >
      {isLoading || !work ? (
        <Center p="xl">
          <Loader />
        </Center>
      ) : (
        <WorkDetails work={work} onEdit={() => onEdit(work)} />
      )}
    </Drawer>
  );
}

function useWorkMutation<V>(work: Work, fn: (v: V) => Promise<Work>, message: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (w) => {
      qc.setQueryData(["works", "one", work.id], w);
      qc.invalidateQueries({ queryKey: ["works", "list"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      notifications.show({ color: "teal", message });
    },
    onError: (e) => notifications.show({ color: "red", message: describeError(e).message }),
  });
}

function WorkDetails({ work, onEdit }: { work: Work; onEdit: () => void }) {
  const can = useCan();
  const setStatus = useWorkMutation(
    work,
    (s: WorkStatus) => post<Work>(`/works/${work.id}/status`, { status: s }),
    he.works.statusChanged,
  );
  const go = (s: WorkStatus) => {
    if (s !== "cancelled") return setStatus.mutate(s);
    modals.openConfirmModal({
      title: he.works.actions.cancelled,
      children: <Text size="sm">{he.works.cancelConfirm}</Text>,
      labels: { confirm: he.works.actions.cancelled, cancel: he.common.cancel },
      confirmProps: { color: "red" },
      onConfirm: () => setStatus.mutate(s),
    });
  };
  const next = can.edit ? NEXT[work.status] : [];
  const canEdit = can.edit && EDITABLE.includes(work.status);

  return (
    <Stack gap="md">
      <Group gap="xs">
        {next
          .filter((s) => s !== "cancelled")
          .map((s, i) => (
            <Button
              key={s}
              variant={i === 0 && s !== "draft" ? "filled" : "default"}
              loading={setStatus.isPending && setStatus.variables === s}
              onClick={() => go(s)}
            >
              {he.works.actions[s]}
            </Button>
          ))}
        {canEdit && (
          <Button variant="default" leftSection={<IconEdit size={16} />} onClick={onEdit}>
            {he.common.edit}
          </Button>
        )}
        {next.includes("cancelled") && (
          <Button variant="subtle" color="red" ms="auto" onClick={() => go("cancelled")}>
            {he.works.actions.cancelled}
          </Button>
        )}
      </Group>
      {work.has_rejection && (
        <Alert color="red" variant="light" icon={<IconAlertTriangle size={18} />}>
          {work.approvals
            .filter((a) => a.status === "rejected")
            .map((a) => `${a.unit_name}: ${he.works.approval.rejected}${a.note ? ` (${a.note})` : ""}`)
            .join(" | ")}
        </Alert>
      )}

      <Tabs defaultValue="details">
        <Tabs.List mb="md">
          <Tabs.Tab value="details">{he.common.details}</Tabs.Tab>
          <Tabs.Tab value="history">{he.common.history}</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="details">
          <Stack gap="md">
            <div className={classes.section}>
              <div className={classes.facts}>
                <Fact label={he.works.dates} value={<span className="tabular">{dateRange(work)}</span>} />
                <Fact
                  label={he.works.hours}
                  value={
                    <>
                      <span className="tabular">
                        {hhmm(work.time_from)}–{hhmm(work.time_to)}
                      </span>
                      {crossesMidnight(work) && (
                        <Text span size="xs" c="dimmed">
                          {" "}
                          ({he.works.crossesMidnight})
                        </Text>
                      )}
                    </>
                  }
                />
                <Fact
                  label={he.works.executor}
                  value={
                    <Group gap={6} wrap="nowrap">
                      <OperatorAvatar person={work.executor} size={22} />
                      {work.executor.full_name}
                    </Group>
                  }
                />
              </div>
            </div>

            <div className={classes.section}>
              <div className={classes.sectionTitle}>
                <IconMapPin size={17} />
                {he.works.sites}
              </div>
              <Stack gap={6}>
                {work.sites.map((s) => (
                  <Group key={s.site_id} gap={8}>
                    <Text fw={600}>{s.site_name}</Text>
                    {s.has_climbing && (
                      <Text size="sm" c="dimmed">
                        <IconStairsUp size={14} style={{ verticalAlign: -2 }} /> {he.works.climbing},{" "}
                        {he.works.heightShort(s.climb_height_m ?? 0)}
                      </Text>
                    )}
                  </Group>
                ))}
              </Stack>
            </div>

            <div className={classes.section}>
              <div className={classes.sectionTitle}>
                <IconBolt size={17} />
                {he.works.outages}
              </div>
              {work.outages.length === 0 ? (
                <Text size="sm" c="dimmed">
                  {he.works.noOutages}
                </Text>
              ) : (
                <Stack gap={6}>
                  {work.outages.map((o) => (
                    <Group key={o.id} gap={8}>
                      <Text fw={600}>{o.outage_type_name}</Text>
                      <Text size="sm" c="dimmed" className="tabular">
                        {outageRange(o.starts_at, o.ends_at)}
                      </Text>
                    </Group>
                  ))}
                </Stack>
              )}
            </div>

            <div className={classes.section}>
              <div className={classes.sectionTitle}>
                <IconChecklist size={17} />
                {he.works.approvers}
                <Text span size="xs" c="dimmed" fw={400}>
                  {he.works.approversAuto}
                </Text>
              </div>
              {work.approvals.length === 0 ? (
                <Text size="sm" c="dimmed">
                  {he.works.noApprovers}
                </Text>
              ) : (
                work.approvals.map((a) => <ApprovalRow key={a.approver_id} work={work} approval={a} />)
              )}
              {work.status === "draft" && work.approvals.length > 0 && (
                <Text size="xs" c="dimmed" mt="xs">
                  {he.works.approvalsClosed}
                </Text>
              )}
            </div>
          </Stack>
        </Tabs.Panel>
        <Tabs.Panel value="history">
          <HistoryTab entityType="works" entityId={work.id} />
        </Tabs.Panel>
      </Tabs>
    </Stack>
  );
}

function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className={classes.factLabel}>{label}</div>
      <div className={classes.factValue}>{value}</div>
    </div>
  );
}

/** "16/12 09:00–11:00", or both dates when it crosses days */
function outageRange(start: string, end: string) {
  const a = localParts(start);
  const b = localParts(end);
  return a.date === b.date
    ? `${fmtDayShort(a.date)} ${fmtTime(start)}–${fmtTime(end)}`
    : `${fmtDayShort(a.date)} ${fmtTime(start)} – ${fmtDayShort(b.date)} ${fmtTime(end)}`;
}

function ApprovalRow({ work, approval: a }: { work: Work; approval: WorkApproval }) {
  // only an approver role sets approvals (spec 4.9); others see the status read-only
  const open = useCan().approve && (work.status === "pending_approval" || work.status === "approved");
  const [note, setNote] = useState(a.note ?? "");
  useEffect(() => setNote(a.note ?? ""), [a.note]);
  const save = useWorkMutation(
    work,
    (v: { status: ApprovalStatus; note: string }) => patch<Work>(`/works/${work.id}/approvals/${a.approver_id}`, v),
    he.works.approvalSaved,
  );
  return (
    <div className={classes.approver}>
      <div>
        <div className={classes.approverName}>{a.unit_name}</div>
        <Text size="sm" c="dimmed">
          {a.contact_rank} {a.contact_name} · <span className="tabular">{a.contact_phone}</span>
        </Text>
        <div className={classes.reasons}>
          {a.reasons.map((r, i) => (
            <span key={i} className={classes.reason}>
              {reasonText(r)}
            </span>
          ))}
        </div>
      </div>
      <SegmentedControl
        size="xs"
        disabled={!open || save.isPending}
        value={a.status}
        onChange={(v) => save.mutate({ status: v as ApprovalStatus, note })}
        color={a.status === "approved" ? "teal" : a.status === "rejected" ? "red" : "gray"}
        data={[
          { value: "pending", label: he.works.approval.pending },
          { value: "approved", label: he.works.approve },
          { value: "rejected", label: he.works.reject },
        ]}
        aria-label={a.unit_name}
      />
      {open && (
        <TextInput
          size="xs"
          placeholder={he.works.note}
          value={note}
          onChange={(e) => setNote(e.currentTarget.value)}
          onBlur={() => note !== (a.note ?? "") && save.mutate({ status: a.status, note })}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          style={{ gridColumn: "1 / -1" }}
        />
      )}
      {a.updated_at && (
        <div className={classes.verdict}>
          {he.works.approval[a.status]}
          {" · "}
          {he.works.by(a.updated_by_name ?? he.history.system_user, fmtDateTime(a.updated_at))}
          {!open && a.note ? ` · ${a.note}` : ""}
        </div>
      )}
    </div>
  );
}
