import { useEffect, useState } from "react";
import { Accordion, Button, Center, Checkbox, Group, Loader, Progress, Stack, Text, Textarea, Title } from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconArrowLeft, IconCircleCheck, IconLock, IconNotes, IconSignature } from "@tabler/icons-react";
import { api, post, type Handover, type HandoverItem, type Shift } from "../../api";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { describeError } from "../../errors";
import { fmtDateTime, fmtDayShort, fmtTime, isoDay } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import classes from "./Handover.module.css";

const GROUPS: HandoverItem["entity_type"][] = ["incident", "work", "outage", "equipment", "log_entry"];

function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

const minutesUntil = (iso: string, now: number) => Math.max(0, Math.ceil((new Date(iso).getTime() - now) / 60_000));

/** Mutations of one handover; the server returns the updated handover. */
function useHandoverAction<V>(fn: (v: V) => Promise<Handover>, message?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["handovers"] });
      if (message) notifications.show({ color: "teal", message });
    },
    onError: (e) => {
      qc.invalidateQueries({ queryKey: ["handovers"] });
      notifications.show({ color: "red", message: describeError(e).message });
    },
  });
}

export function HandoverPage() {
  const current = useQuery({
    queryKey: ["handovers", "current"],
    queryFn: () => api<Handover[]>("/handovers/current"),
    refetchInterval: 30_000,
  });
  const recent = useQuery({ queryKey: ["handovers", "recent"], queryFn: () => api<Handover[]>("/handovers/recent") });

  return (
    <Stack gap="lg">
      <Title order={2} fz={24}>
        {he.handover.title}
      </Title>
      {current.isLoading ? (
        <Center h={200}>
          <Loader />
        </Center>
      ) : current.data?.length ? (
        current.data.map((h) => <CurrentHandover key={h.id} handover={h} />)
      ) : (
        <div className={classes.empty}>
          <IconCircleCheck size={34} stroke={1.5} />
          <Text fw={600} fz={17}>
            {he.handover.emptyTitle}
          </Text>
          <Text c="dimmed" maw={560} ta="center">
            {he.handover.emptyBody}
          </Text>
        </div>
      )}
      <Recent handovers={recent.data} loading={recent.isLoading} />
    </Stack>
  );
}

// ------------------------------------------------------------------ current

function CurrentHandover({ handover: h }: { handover: Handover }) {
  const now = useNow();
  const can = useCan(); // a viewer follows the handover but does not sign it (spec 4.9)
  const locked = h.locked || new Date(h.locks_at).getTime() <= now;
  const open = h.items.filter((i) => i.is_open);
  const done = open.filter((i) => i.acknowledged).length;
  const sign = useHandoverAction(() => post<Handover>(`/handovers/${h.id}/complete`), he.handover.signed);

  const confirmSign = () =>
    modals.openConfirmModal({
      title: he.handover.signTitle,
      children: <Text fz={15}>{he.handover.signBody}</Text>,
      labels: { confirm: he.handover.signConfirm, cancel: he.common.cancel },
      onConfirm: () => sign.mutate(undefined),
    });

  return (
    <section className={classes.current} data-locked={locked || undefined}>
      <header className={classes.currentHead}>
        <span className={classes.phase} data-phase={locked ? "locked" : "draft"}>
          {locked ? <IconLock size={15} /> : <IconNotes size={15} />}
          {he.handover.phase[locked ? "locked" : "draft"]}
        </span>
        <Text className={classes.hint}>
          {locked ? he.handover.lockedNow(fmtTime(h.lock_ends_at)) : he.handover.untilLock(fmtTime(h.locks_at))}
        </Text>
        <span className={classes.countdown}>
          {he.handover.minutesLeft(minutesUntil(locked ? h.lock_ends_at : h.locks_at, now))}
        </span>
      </header>

      <div className={classes.pair}>
        <ShiftSide label={he.handover.outgoing} shift={h.outgoing} />
        <IconArrowLeft className={classes.pairArrow} size={26} stroke={1.6} />
        <ShiftSide label={he.handover.incoming} shift={h.incoming} />
      </div>
      <Timeline handover={h} now={now} />

      <div className={classes.body}>
        <div className={classes.checklist}>
          <Report handover={h} readOnly={!can.edit} />
        </div>
        <aside className={classes.side}>
          <Notes handover={h} readOnly={!can.edit} />
          <div className={classes.signBox}>
            <Group justify="space-between" mb={6}>
              <Text fw={600} fz={14}>
                {open.length === 0
                  ? he.handover.noneOpen
                  : done === open.length
                    ? he.handover.allDone
                    : he.handover.progress(done, open.length)}
              </Text>
            </Group>
            <Progress value={open.length ? (done / open.length) * 100 : 100} color={done === open.length ? "teal" : "sun"} size="md" radius="xl" />
            <Button
              fullWidth
              mt="md"
              size="md"
              leftSection={<IconSignature size={19} />}
              disabled={!can.edit || done < open.length}
              loading={sign.isPending}
              onClick={confirmSign}
            >
              {he.handover.sign}
            </Button>
          </div>
        </aside>
      </div>
    </section>
  );
}

function ShiftSide({ label, shift }: { label: string; shift: Shift }) {
  const day = fmtDayShort(isoDay(new Date(shift.starts_at)));
  return (
    <div className={classes.side1}>
      <span className={classes.sideLabel}>{label}</span>
      <span className={classes.sideName}>
        {shift.type_name} <span className={classes.sideMeta}>{shift.scheme_name}</span>
      </span>
      <span className={classes.sideTime}>
        {day}{" "}
        <span dir="ltr">
          {fmtTime(shift.starts_at)}–{fmtTime(shift.ends_at)}
        </span>
      </span>
      <div className={classes.people}>
        {shift.operators.length ? (
          shift.operators.map((p) => (
            <span key={p.id} className={classes.person}>
              <OperatorAvatar person={p} size={26} />
              {p.full_name}
            </span>
          ))
        ) : (
          <Text c="dimmed" fz={13}>
            {he.topbar.noOperators}
          </Text>
        )}
      </div>
    </div>
  );
}

/** Draft (30 min) → lock → automatic release (60 min), with a "now" marker. */
function Timeline({ handover: h, now }: { handover: Handover; now: number }) {
  const lock = new Date(h.locks_at).getTime();
  const start = lock - 30 * 60_000;
  const end = new Date(h.lock_ends_at).getTime();
  const pos = Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100));
  const split = ((lock - start) / (end - start)) * 100;
  return (
    <div className={classes.timeline}>
      <div className={classes.track}>
        <span className={classes.trackDraft} style={{ inlineSize: `${split}%` }} />
        <span className={classes.trackLock} style={{ inlineSize: `${100 - split}%` }} />
        <span className={classes.now} style={{ insetInlineStart: `${pos}%` }} />
      </div>
      <div className={classes.ticks}>
        <span style={{ insetInlineStart: 0 }}>
          {he.handover.timeline.draft} {fmtTime(new Date(start))}
        </span>
        <span style={{ insetInlineStart: `${split}%` }}>
          {he.handover.timeline.lock} {fmtTime(h.locks_at)}
        </span>
        <span style={{ insetInlineEnd: 0 }}>
          {he.handover.timeline.release} {fmtTime(h.lock_ends_at)}
        </span>
      </div>
    </div>
  );
}

function Notes({ handover: h, readOnly }: { handover: Handover; readOnly?: boolean }) {
  const [value, setValue] = useState(h.outgoing_notes ?? "");
  useEffect(() => setValue(h.outgoing_notes ?? ""), [h.id, h.outgoing_notes]);
  const save = useHandoverAction(
    (notes: string) => api<Handover>(`/handovers/${h.id}/notes`, { method: "PUT", body: JSON.stringify({ outgoing_notes: notes }) }),
    he.handover.notesSaved,
  );
  const dirty = value.trim() !== (h.outgoing_notes ?? "");
  return (
    <div className={classes.notes}>
      <Textarea
        label={he.handover.notes}
        placeholder={he.handover.notesPlaceholder}
        autosize
        minRows={4}
        maxRows={12}
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        readOnly={readOnly}
      />
      {!readOnly && (
        <Button variant="light" mt={8} size="xs" disabled={!dirty} loading={save.isPending} onClick={() => save.mutate(value)}>
          {he.handover.notesSave}
        </Button>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ report (checklist)

function Report({ handover: h, readOnly }: { handover: Handover; readOnly?: boolean }) {
  // optimistic: the box flips at once, the server's answer replaces it
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({});
  const ack = useHandoverAction(async (v: { id: string; acknowledged: boolean }) => {
    try {
      return await api<Handover>(`/handovers/${h.id}/items/${v.id}`, {
        method: "PUT",
        body: JSON.stringify({ acknowledged: v.acknowledged }),
      });
    } finally {
      setOptimistic(({ [v.id]: _, ...rest }) => rest);
    }
  });
  const toggle = (id: string, acknowledged: boolean) => {
    setOptimistic((o) => ({ ...o, [id]: acknowledged }));
    ack.mutate({ id, acknowledged });
  };
  if (!h.items.length) return <Text c="dimmed">{he.handover.noItems}</Text>;
  return (
    <Stack gap="md">
      {GROUPS.map((g) => {
        const items = h.items.filter((i) => i.entity_type === g);
        if (!items.length) return null;
        const open = items.filter((i) => i.is_open).length;
        return (
          <div key={g} className={classes.group}>
            <div className={classes.groupHead}>
              <span>{he.handover.groups[g]}</span>
              {open > 0 && <span className={classes.groupCount}>{he.handover.openCount(open)}</span>}
            </div>
            {items.map((i) => (
              <label key={i.id} className={classes.item} data-open={i.is_open || undefined} data-acked={i.acknowledged || undefined}>
                <Checkbox
                  checked={optimistic[i.id] ?? i.acknowledged}
                  disabled={readOnly || i.id in optimistic}
                  onChange={(e) => toggle(i.id, e.currentTarget.checked)}
                  aria-label={he.handover.ack}
                  color="teal"
                  size="md"
                />
                <span className={classes.kind} data-kind={i.kind} data-open={i.is_open || undefined}>
                  {he.handover.kinds[i.kind] ?? i.kind}
                </span>
                <span className={classes.summary}>{i.summary}</span>
                <span className={classes.ackMeta}>
                  {i.acknowledged && i.acknowledged_by_name && i.acknowledged_at
                    ? he.handover.ackBy(i.acknowledged_by_name, fmtTime(i.acknowledged_at))
                    : !readOnly && i.is_open
                      ? he.handover.ack
                      : ""}
                </span>
              </label>
            ))}
          </div>
        );
      })}
    </Stack>
  );
}

// ------------------------------------------------------------------ history

function Recent({ handovers, loading }: { handovers?: Handover[]; loading: boolean }) {
  return (
    <section>
      <Title order={3} fz={18} mb="sm">
        {he.handover.recent}
      </Title>
      {loading ? (
        <Loader size="sm" />
      ) : !handovers?.length ? (
        <Text c="dimmed">{he.handover.noRecent}</Text>
      ) : (
        <Accordion variant="separated" radius="md" classNames={{ item: classes.recentItem }}>
          {handovers.map((h) => (
            <Accordion.Item key={h.id} value={h.id}>
              <Accordion.Control>
                <div className={classes.recentHead}>
                  <span className={classes.phase} data-phase={h.status}>
                    {he.handover.phase[h.status]}
                  </span>
                  <span className={classes.recentShifts}>
                    {h.outgoing.type_name}{" "}
                    <span dir="ltr">
                      {fmtTime(h.outgoing.starts_at)}–{fmtTime(h.outgoing.ends_at)}
                    </span>
                    <IconArrowLeft size={15} className={classes.inlineArrow} />
                    {h.incoming.type_name}
                  </span>
                  <span className={classes.recentMeta}>
                    {h.status === "completed" && h.completed_by_name && h.completed_at
                      ? he.handover.signedBy(h.completed_by_name, fmtDateTime(h.completed_at))
                      : fmtDateTime(h.locks_at)}
                  </span>
                </div>
              </Accordion.Control>
              <Accordion.Panel>
                {h.status === "skipped" && <div className={classes.skipped}>{he.handover.skippedNote}</div>}
                <div className={classes.recentNotes}>
                  <span className={classes.sideLabel}>{he.handover.notes}</span>
                  <Text fz={14} style={{ whiteSpace: "pre-wrap" }} c={h.outgoing_notes ? undefined : "dimmed"}>
                    {h.outgoing_notes ?? he.handover.noNotes}
                  </Text>
                </div>
                <Report handover={h} readOnly />
              </Accordion.Panel>
            </Accordion.Item>
          ))}
        </Accordion>
      )}
    </section>
  );
}
