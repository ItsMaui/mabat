import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ActionIcon,
  Button,
  Center,
  Checkbox,
  Chip,
  Group,
  Loader,
  Menu,
  Modal,
  SegmentedControl,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { DateInput, DatePickerInput, type DatesRangeValue } from "@mantine/dates";
import { useDebouncedValue } from "@mantine/hooks";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  IconAlertTriangle,
  IconBuildingBroadcastTower,
  IconDots,
  IconFlag,
  IconFlagFilled,
  IconPencil,
  IconRouter,
  IconSearch,
  IconTool,
  IconTrash,
} from "@tabler/icons-react";
import { api, del, post, type Equipment, type Incident, type OpsLogEntry, type LogKind, type Site, type Work } from "../../api";
import { useCan } from "../../auth";
import { ExportButton } from "../../components/ExportButton";
import { describeError } from "../../errors";
import type { XCol } from "../../export";
import { addDays, dayToDate, fmtDateTime, fmtDay, fmtDayWeekday, fmtTime, isoDay, localParts } from "../../format";
import { he } from "../../he";
import { toOptions, useList } from "../../hooks";
import list from "../works/Works.module.css";
import classes from "./Log.module.css";

const T = he.log;
const KINDS: LogKind[] = ["event", "report", "call", "instruction", "note"];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const LOG_COLS: XCol<OpsLogEntry>[] = [
  { header: T.cols.when, value: (e) => fmtDateTime(e.occurred_at), width: 17 },
  { header: T.cols.kind, value: (e) => T.kinds[e.kind] },
  { header: T.cols.body, value: (e) => e.body, width: 60 },
  { header: T.cols.important, value: (e) => (e.is_important ? he.common.yes : "") },
  { header: T.cols.link, value: (e) => linkName(e) ?? "" , width: 30 },
  { header: T.cols.shift, value: (e) => e.shift?.label ?? "" , width: 22 },
  { header: T.cols.author, value: (e) => e.author_name ?? "" },
];

function linkName(e: OpsLogEntry) {
  return [e.site?.name, e.equipment?.name, e.incident?.name, e.work?.name].filter(Boolean).join(" · ") || null;
}

// ------------------------------------------------------------------ the link picker (one record of four kinds)

type LinkValue = string | null; // "<kind>:<id>"
const LINK_KEYS = { site: "site_id", equipment: "equipment_id", incident: "incident_id", work: "work_id" } as const;
type LinkKind = keyof typeof LINK_KEYS;

function linkOf(e: OpsLogEntry | null): LinkValue {
  if (!e) return null;
  if (e.incident) return `incident:${e.incident.id}`;
  if (e.work) return `work:${e.work.id}`;
  if (e.equipment) return `equipment:${e.equipment.id}`;
  if (e.site) return `site:${e.site.id}`;
  return null;
}

function linkBody(v: LinkValue) {
  const out: Record<string, string | null> = { site_id: null, equipment_id: null, incident_id: null, work_id: null };
  if (v) {
    const [kind, id] = v.split(":") as [LinkKind, string];
    out[LINK_KEYS[kind]] = id;
  }
  return out;
}

function useLinkOptions(keep: OpsLogEntry | null) {
  const { data: sites } = useList<Site>("/sites");
  const { data: equipment } = useList<Equipment>("/equipment");
  const { data: incidents } = useQuery({
    queryKey: ["incidents", "list", "status=open&status=in_progress&status=waiting_external"],
    queryFn: () => api<Incident[]>("/incidents?status=open&status=in_progress&status=waiting_external"),
  });
  const { data: works } = useQuery({
    queryKey: ["works", "list", "live"],
    queryFn: () => api<Work[]>("/works?status=pending_approval&status=approved&status=in_progress"),
  });
  return useMemo(() => {
    const groups = [
      { group: T.linkGroups.incident, items: (incidents ?? []).map((i) => ({ value: `incident:${i.id}`, label: i.description })) },
      { group: T.linkGroups.work, items: (works ?? []).map((w) => ({ value: `work:${w.id}`, label: w.purpose })) },
      { group: T.linkGroups.site, items: toOptions(sites, (s) => s.name, keep?.site?.id).map((o) => ({ ...o, value: `site:${o.value}` })) },
      {
        group: T.linkGroups.equipment,
        items: toOptions(equipment, (e) => `${e.type_name} ${e.serial_number}`, keep?.equipment?.id).map((o) => ({
          ...o,
          value: `equipment:${o.value}`,
        })),
      },
    ];
    // a closed incident or a finished work linked earlier stays selectable
    if (keep?.incident && !groups[0].items.some((o) => o.value === `incident:${keep.incident!.id}`))
      groups[0].items.unshift({ value: `incident:${keep.incident.id}`, label: keep.incident.name });
    if (keep?.work && !groups[1].items.some((o) => o.value === `work:${keep.work!.id}`))
      groups[1].items.unshift({ value: `work:${keep.work.id}`, label: keep.work.name });
    return groups.filter((g) => g.items.length);
  }, [sites, equipment, incidents, works, keep]);
}

// ------------------------------------------------------------------ page

export function LogPage() {
  const can = useCan();
  const today = isoDay(new Date());
  const [range, setRange] = useState<DatesRangeValue>([dayToDate(addDays(today, -2)), dayToDate(today)]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [important, setImportant] = useState(false);
  const [q, setQ] = useState("");
  const [debouncedQ] = useDebouncedValue(q.trim(), 250);
  const [editing, setEditing] = useState<OpsLogEntry | null>(null);

  const params = new URLSearchParams();
  if (range[0]) params.set("date_from", isoDay(range[0]));
  if (range[1]) params.set("date_to", isoDay(range[1]));
  kinds.forEach((k) => params.append("kind", k));
  if (important) params.set("important", "true");
  if (debouncedQ) params.set("q", debouncedQ);
  const qs = params.toString();
  const { data, isLoading, isFetching } = useQuery({
    queryKey: ["log", qs],
    queryFn: () => api<OpsLogEntry[]>(`/log?${qs}`),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
  const filtered = kinds.length > 0 || important || Boolean(q) || range[0]?.getTime() !== dayToDate(addDays(today, -2)).getTime();

  return (
    <Stack gap="md">
      <div className={list.head}>
        <Title order={2} fz={24}>
          {T.title}
        </Title>
        {data && <span className={list.count}>{he.common.rows(data.length)}</span>}
        <Group gap="sm" className={list.newBtn}>
          <ExportButton name={T.title} cols={LOG_COLS} rows={data} />
        </Group>
      </div>

      {can.edit && <Composer />}

      <div className={list.filters}>
        <DatePickerInput
          type="range"
          label={T.dates}
          value={range}
          onChange={setRange}
          valueFormat="DD/MM/YYYY"
          locale="he"
          firstDayOfWeek={0}
          clearable
          allowSingleDateInRange
          w={250}
        />
        <TextInput
          label={T.search}
          leftSection={<IconSearch size={16} />}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          w={220}
        />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {T.kind}
          </Text>
          <Chip.Group multiple value={kinds} onChange={setKinds}>
            <Group gap={6}>
              {KINDS.map((k) => (
                <Chip key={k} value={k} size="sm" variant="light">
                  {T.kinds[k]}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        </Stack>
        <Switch label={T.importantOnly} checked={important} onChange={(e) => setImportant(e.currentTarget.checked)} mb={8} />
        {filtered && (
          <Button
            variant="subtle"
            onClick={() => {
              setRange([dayToDate(addDays(today, -2)), dayToDate(today)]);
              setKinds([]);
              setImportant(false);
              setQ("");
            }}
          >
            {T.clear}
          </Button>
        )}
      </div>

      {isLoading || !data ? (
        <Center p="xl">
          <Loader />
        </Center>
      ) : !data.length ? (
        <div className={classes.empty}>{filtered ? T.noneFiltered : T.none}</div>
      ) : (
        <Timeline entries={data} stale={isFetching} onEdit={can.edit ? setEditing : undefined} />
      )}

      {editing && <EditModal entry={editing} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

// ------------------------------------------------------------------ timeline

function Timeline({ entries, stale, onEdit }: { entries: OpsLogEntry[]; stale: boolean; onEdit?: (e: OpsLogEntry) => void }) {
  const days: { day: string; items: OpsLogEntry[] }[] = [];
  for (const e of entries) {
    const day = localParts(e.occurred_at).date;
    if (days.at(-1)?.day !== day) days.push({ day, items: [] });
    days.at(-1)!.items.push(e);
  }
  return (
    <div className={classes.days} data-stale={stale || undefined}>
      {days.map((d) => (
        <section key={d.day} className={classes.day} aria-label={fmtDayWeekday(d.day)}>
          <h3 className={classes.dayHead}>
            {fmtDayWeekday(d.day)} <span className="tabular">{fmtDay(d.day)}</span>
            <span className={classes.dayCount}>{he.common.rows(d.items.length)}</span>
          </h3>
          <ol className={classes.entries}>
            {d.items.map((e, i) => {
              const newShift = e.shift?.id !== d.items[i - 1]?.shift?.id;
              return (
                <li key={e.id} className={classes.entry} data-important={e.is_important || undefined}>
                  {newShift && e.shift && <div className={classes.shiftMark}>{T.shiftMark(e.shift.name, fmtTime(e.shift.starts_at))}</div>}
                  <div className={classes.row}>
                    <span className={`${classes.time} tabular`}>{fmtTime(e.occurred_at)}</span>
                    <span className={classes.kind} data-kind={e.kind}>
                      {T.kinds[e.kind]}
                    </span>
                    <div className={classes.content}>
                      <p className={classes.body}>
                        {e.is_important && (
                          <span className={classes.flag} title={T.important}>
                            <IconFlagFilled size={14} /> {T.important}
                          </span>
                        )}
                        {e.body}
                      </p>
                      <div className={classes.meta}>
                        <EntryLinks e={e} />
                        <span>
                          {e.author_name ?? T.system}
                          {e.edited && ` · ${T.edited}`}
                        </span>
                      </div>
                    </div>
                    {onEdit && <EntryMenu entry={e} onEdit={() => onEdit(e)} />}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}

function EntryLinks({ e }: { e: OpsLogEntry }) {
  const links = [
    e.incident && { to: `/incidents?open=${e.incident.id}`, icon: IconAlertTriangle, name: e.incident.name },
    e.work && { to: `/works?open=${e.work.id}`, icon: IconTool, name: e.work.name },
    e.site && { to: `/descriptors/sites?open=${e.site.id}`, icon: IconBuildingBroadcastTower, name: e.site.name },
    e.equipment && { to: `/descriptors/equipment?open=${e.equipment.id}`, icon: IconRouter, name: e.equipment.name },
  ].filter(Boolean) as { to: string; icon: typeof IconTool; name: string }[];
  return (
    <>
      {links.map((l) => (
        <Link key={l.to} to={l.to} className={classes.link}>
          <l.icon size={14} stroke={1.7} />
          {l.name}
        </Link>
      ))}
    </>
  );
}

function EntryMenu({ entry, onEdit }: { entry: OpsLogEntry; onEdit: () => void }) {
  const qc = useQueryClient();
  const remove = useMutation({
    mutationFn: () => del(`/log/${entry.id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["log"] });
      notifications.show({ color: "teal", message: T.deleted });
    },
    onError: (e) => notifications.show({ color: "red", message: describeError(e).message }),
  });
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <ActionIcon variant="subtle" color="gray" aria-label={T.actions} className={classes.menu}>
          <IconDots size={18} />
        </ActionIcon>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconPencil size={16} />} onClick={onEdit}>
          {T.edit}
        </Menu.Item>
        <Menu.Item
          color="red"
          leftSection={<IconTrash size={16} />}
          onClick={() =>
            modals.openConfirmModal({
              title: T.deleteTitle,
              children: <Text size="sm">{T.deleteConfirm}</Text>,
              labels: { confirm: T.delete, cancel: he.common.cancel },
              confirmProps: { color: "red" },
              onConfirm: () => remove.mutate(),
            })
          }
        >
          {T.delete}
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );
}

// ------------------------------------------------------------------ writing

function useSaveEntry(id?: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      id ? api<OpsLogEntry>(`/log/${id}`, { method: "PUT", body: JSON.stringify(body) }) : post<OpsLogEntry>("/log", body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["log"] });
      qc.invalidateQueries({ queryKey: ["history"] });
    },
  });
}

/** Today's (or, past midnight, yesterday's) "YYYY-MM-DDTHH:MM" for a time typed now. */
function recentAt(time: string): string {
  const now = new Date();
  const { date } = localParts(now);
  const at = `${date}T${time}`;
  const nowLocal = `${date}T${localParts(now).time}`;
  return at > nowLocal ? `${addDays(date, -1)}T${time}` : at;
}

/** Quick entry at the top of the page: text, kind, optional time, link and importance; Ctrl+Enter writes it. */
function Composer() {
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<LogKind>("event");
  const [time, setTime] = useState("");
  const [link, setLink] = useState<LinkValue>(null);
  const [important, setImportant] = useState(false);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const options = useLinkOptions(null);
  const save = useSaveEntry();

  const submit = () => {
    if (!body.trim()) return setError({ field: "body", message: he.common.required });
    if (time && !TIME_RE.test(time)) return setError({ field: "time", message: he.common.invalidTime });
    setError(null);
    save.mutate(
      { body: body.trim(), kind, is_important: important, occurred_at: time ? recentAt(time) : null, ...linkBody(link) },
      {
        onSuccess: () => {
          setBody("");
          setTime("");
          setLink(null);
          setImportant(false);
          notifications.show({ color: "teal", message: T.written });
        },
        onError: (e) => {
          const d = describeError(e);
          setError({ field: d.field === "occurred_at" ? "time" : d.field, message: d.message });
        },
      },
    );
  };

  return (
    <form
      className={classes.composer}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Textarea
        aria-label={T.body}
        placeholder={T.placeholder}
        value={body}
        onChange={(e) => setBody(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            submit();
          }
        }}
        autosize
        minRows={2}
        maxRows={8}
        maxLength={4000}
        error={error && error.field !== "time" ? error.message : undefined}
      />
      <div className={classes.composerRow}>
        <SegmentedControl
          size="sm"
          value={kind}
          onChange={(v) => setKind(v as LogKind)}
          data={KINDS.map((k) => ({ value: k, label: T.kinds[k] }))}
          aria-label={T.kind}
        />
        <TextInput
          aria-label={T.time}
          placeholder={T.now}
          value={time}
          onChange={(e) => setTime(e.currentTarget.value)}
          w={92}
          maxLength={5}
          className="tabular"
          error={error?.field === "time" ? error.message : undefined}
          leftSectionWidth={0}
        />
        <Select
          aria-label={T.link}
          placeholder={T.link}
          data={options}
          value={link}
          onChange={setLink}
          searchable
          clearable
          w={280}
          comboboxProps={{ withinPortal: true }}
        />
        <Checkbox
          label={T.markImportant}
          checked={important}
          onChange={(e) => setImportant(e.currentTarget.checked)}
          icon={({ className }) => <IconFlag className={className} />}
        />
        <Button type="submit" loading={save.isPending} className={classes.write}>
          {T.write}
        </Button>
      </div>
      <Text size="xs" c="dimmed">{T.composerHint}</Text>
    </form>
  );
}

function EditModal({ entry, onClose }: { entry: OpsLogEntry; onClose: () => void }) {
  const at = localParts(entry.occurred_at);
  const [body, setBody] = useState(entry.body);
  const [kind, setKind] = useState<LogKind>(entry.kind);
  const [day, setDay] = useState<Date | null>(dayToDate(at.date));
  const [time, setTime] = useState(at.time);
  const [link, setLink] = useState<LinkValue>(linkOf(entry));
  const [important, setImportant] = useState(entry.is_important);
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const options = useLinkOptions(entry);
  const save = useSaveEntry(entry.id);

  const submit = () => {
    if (!body.trim()) return setError({ field: "body", message: he.common.required });
    if (!day || !TIME_RE.test(time)) return setError({ field: "time", message: he.common.invalidTime });
    save.mutate(
      { body: body.trim(), kind, is_important: important, occurred_at: `${isoDay(day)}T${time}`, ...linkBody(link) },
      {
        onSuccess: () => {
          notifications.show({ color: "teal", message: T.saved });
          onClose();
        },
        onError: (e) => {
          const d = describeError(e);
          setError({ field: d.field === "occurred_at" ? "time" : d.field, message: d.message });
        },
      },
    );
  };

  return (
    <Modal opened onClose={onClose} size={620} title={<Text fw={700} size="lg">{T.editTitle}</Text>}>
      <Stack gap="md">
        <Textarea
          label={T.body}
          withAsterisk
          value={body}
          onChange={(e) => setBody(e.currentTarget.value)}
          autosize
          minRows={3}
          maxRows={10}
          maxLength={4000}
          data-autofocus
          error={error?.field === "body" ? error.message : undefined}
        />
        <SegmentedControl value={kind} onChange={(v) => setKind(v as LogKind)} data={KINDS.map((k) => ({ value: k, label: T.kinds[k] }))} />
        <Group gap="xs" align="start">
          <DateInput label={T.day} value={day} onChange={setDay} valueFormat="DD/MM/YYYY" locale="he" firstDayOfWeek={0}
                     maxDate={new Date()} w={150} />
          <TextInput label={T.time} value={time} onChange={(e) => setTime(e.currentTarget.value)} w={90} maxLength={5}
                     error={error?.field === "time" ? error.message : undefined} />
        </Group>
        <Select label={T.link} data={options} value={link} onChange={setLink} searchable clearable />
        <Checkbox label={T.markImportant} description={T.importantHint} checked={important}
                  onChange={(e) => setImportant(e.currentTarget.checked)} />
        {error && !["body", "time"].includes(error.field ?? "") && <Text c="red" size="sm">{error.message}</Text>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {he.common.cancel}
          </Button>
          <Button onClick={submit} loading={save.isPending}>
            {he.common.save}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
