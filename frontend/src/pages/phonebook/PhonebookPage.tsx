import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ActionIcon, Badge, Button, Center, Group, Loader, SegmentedControl, Select, Stack, TextInput, Title, Tooltip, UnstyledButton } from "@mantine/core";
import { useClipboard } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { useQuery } from "@tanstack/react-query";
import { IconAddressBook, IconPencil, IconPhone, IconPrinter, IconSearch } from "@tabler/icons-react";
import { api, type PhonebookEntry } from "../../api";
import { useCan } from "../../auth";
import { ExportButton } from "../../components/ExportButton";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import type { XCol } from "../../export";
import { he } from "../../he";
import list from "../works/Works.module.css";
import classes from "./Phonebook.module.css";

const T = he.phonebook;
type Show = "all" | "operators" | "others" | "approvers" | "contacts";
const NO_UNIT = "__none__";

const COLS: XCol<PhonebookEntry>[] = [
  { header: T.cols.name, value: (e) => e.name, width: 24 },
  { header: he.fields.rank, value: (e) => e.rank ?? "" },
  { header: he.fields.position, value: (e) => e.position ?? "", width: 18 },
  { header: he.people.unit, value: (e) => e.unit_name ?? "", width: 18 },
  { header: he.fields.phone, value: (e) => e.phone ?? "", width: 15 },
  { header: he.fields.red_phone, value: (e) => e.red_phone ?? "" },
  { header: T.cols.approverFor, value: (e) => e.approver_units.join(", "), width: 24 },
  { header: he.fields.notes, value: (e) => e.notes ?? "", width: 26 },
];

const digits = (s: string) => s.replace(/[^0-9]/g, "");

function matches(e: PhonebookEntry, q: string): boolean {
  if (!q) return true;
  const text = [e.name, e.rank, e.position, e.unit_name, e.notes, ...e.approver_units].join(" ").toLowerCase();
  if (text.includes(q.toLowerCase())) return true;
  const d = digits(q);
  return d.length >= 2 && [e.phone, e.red_phone].some((n) => n && digits(n).includes(d));
}

function shows(e: PhonebookEntry, show: Show): boolean {
  switch (show) {
    case "operators":
      return e.category === "shift_operator";
    case "others":
      return e.category === "other";
    case "approvers":
      return e.approver_units.length > 0;
    case "contacts":
      return e.kind === "contact";
    default:
      return true;
  }
}

/** A number as a button: a click copies it (the workstations have no dialer). */
function Number({ value, red }: { value: string | null; red?: boolean }) {
  const clipboard = useClipboard({ timeout: 1200 });
  if (!value) return <span className={classes.noNumber}>—</span>;
  return (
    <Tooltip label={clipboard.copied ? T.copied : T.copy} withArrow openDelay={300}>
      <UnstyledButton
        className={classes.number}
        data-red={red || undefined}
        aria-label={`${red ? he.fields.red_phone : he.fields.phone} ${value}`}
        onClick={() => {
          clipboard.copy(value);
          notifications.show({ message: `${T.copied}: ${value}`, autoClose: 1500 });
        }}
      >
        <IconPhone size={15} stroke={1.8} />
        <span dir="ltr">{value}</span>
      </UnstyledButton>
    </Tooltip>
  );
}

function Row({ e, canEdit }: { e: PhonebookEntry; canEdit: boolean }) {
  const href = e.kind === "person" ? `/descriptors/people?open=${e.id}` : `/descriptors/contacts?open=${e.id}`;
  return (
    <div className={classes.row} data-contact={e.kind === "contact" || undefined}>
      <div className={classes.who}>
        {e.kind === "person" ? (
          <OperatorAvatar person={{ full_name: e.name, photo_url: e.photo_url, color: e.color }} size={34} />
        ) : (
          <span className={classes.lineIcon}>
            <IconAddressBook size={18} stroke={1.7} />
          </span>
        )}
        <div className={classes.names}>
          <div className={classes.name}>
            {e.rank && <span className={classes.rank}>{e.rank}</span>}
            {e.name}
          </div>
          <div className={classes.sub}>
            {[e.position ?? (e.kind === "person" ? he.enums.category[e.category ?? "other"] : T.line), e.notes]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>
      </div>
      <div className={classes.tags}>
        {e.on_shift.length > 0 && (
          <Badge size="sm" variant="filled" color="sun" className={classes.onShift}>
            {T.onShiftBadge(e.on_shift.join(", "))}
          </Badge>
        )}
        {e.approver_units.map((u) => (
          <Badge key={u} size="sm" variant="light" color="night">
            {T.approverFor(u)}
          </Badge>
        ))}
      </div>
      <Number value={e.phone} />
      <Number value={e.red_phone} red />
      <div className={classes.edit}>
        {canEdit && (
          <Tooltip label={he.common.edit}>
            <ActionIcon component={Link} to={href} variant="subtle" color="gray" aria-label={he.common.edit}>
              <IconPencil size={16} />
            </ActionIcon>
          </Tooltip>
        )}
      </div>
    </div>
  );
}

export function PhonebookPage() {
  const can = useCan();
  const { data, isLoading } = useQuery({
    queryKey: ["phonebook"],
    queryFn: () => api<{ entries: PhonebookEntry[] }>("/phonebook"),
    refetchInterval: 60_000,
  });
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [unit, setUnit] = useState<string | null>(null);
  const entries = data?.entries;

  const units = useMemo(() => {
    const names = new Map<string, string>();
    entries?.forEach((e) => names.set(e.unit_id ?? NO_UNIT, e.unit_name ?? T.noUnit));
    return [...names.entries()]
      .sort(([a, x], [b, y]) => (a === NO_UNIT ? 1 : b === NO_UNIT ? -1 : x.localeCompare(y, "he")))
      .map(([value, label]) => ({ value, label }));
  }, [entries]);

  const visible = useMemo(
    () =>
      (entries ?? []).filter(
        (e) => shows(e, show) && matches(e, q.trim()) && (!unit || (e.unit_id ?? NO_UNIT) === unit),
      ),
    [entries, show, q, unit],
  );

  const groups = useMemo(() => {
    const by = new Map<string, PhonebookEntry[]>();
    for (const e of visible) {
      const key = e.unit_id ?? NO_UNIT;
      by.set(key, [...(by.get(key) ?? []), e]);
    }
    return units
      .filter((u) => by.has(u.value))
      .map((u) => ({
        ...u,
        // the unit's lines (desks, call centers) first, then its people by name
        rows: by.get(u.value)!.sort((a, b) =>
          a.kind !== b.kind ? (a.kind === "contact" ? -1 : 1) : a.name.localeCompare(b.name, "he"),
        ),
      }));
  }, [visible, units]);

  const onShift = (entries ?? []).filter((e) => e.on_shift.length > 0);

  return (
    <Stack gap="md">
      <div className={list.head}>
        <Title order={2} fz={24}>
          {T.title}
        </Title>
        {entries && <span className={list.count}>{he.common.rows(visible.length)}</span>}
        <Group gap="sm" className={`${list.newBtn} ${classes.noPrint}`}>
          <ExportButton name={T.title} cols={COLS} rows={visible} />
          <Button variant="default" leftSection={<IconPrinter size={18} />} onClick={() => window.print()}>
            {T.print}
          </Button>
        </Group>
      </div>

      {onShift.length > 0 && (
        <section className={classes.duty} aria-label={T.onShiftNow}>
          <h3 className={classes.dutyTitle}>{T.onShiftNow}</h3>
          <div className={classes.dutyList}>
            {onShift.map((e) => (
              <div key={e.id} className={classes.dutyCard}>
                <OperatorAvatar person={{ full_name: e.name, photo_url: e.photo_url, color: e.color }} size={38} />
                <div className={classes.names}>
                  <div className={classes.name}>{e.name}</div>
                  <div className={classes.sub}>{[e.position, e.on_shift.join(", ")].filter(Boolean).join(" · ")}</div>
                </div>
                <Number value={e.phone} />
              </div>
            ))}
          </div>
        </section>
      )}

      <div className={`${list.filters} ${classes.noPrint}`}>
        <TextInput
          className={classes.search}
          label={he.common.search}
          placeholder={T.searchPlaceholder}
          leftSection={<IconSearch size={16} />}
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          data-autofocus
          autoFocus
        />
        <SegmentedControl
          value={show}
          onChange={(v) => setShow(v as Show)}
          data={(["all", "operators", "others", "approvers", "contacts"] as const).map((v) => ({
            value: v,
            label: T.show[v],
          }))}
        />
        <Select
          label={he.people.unit}
          placeholder={he.common.all}
          data={units}
          value={unit}
          onChange={setUnit}
          clearable
          searchable
          w={220}
        />
      </div>

      {isLoading ? (
        <Center p="xl">
          <Loader />
        </Center>
      ) : groups.length === 0 ? (
        <div className={classes.empty}>{q ? T.none(q) : T.empty}</div>
      ) : (
        <div className={classes.groups}>
          {groups.map((g) => (
            <section key={g.value} className={classes.group}>
              <h3 className={classes.groupHead}>
                {g.label}
                <span className={classes.groupCount}>{g.rows.length}</span>
              </h3>
              <div className={classes.colHead} aria-hidden>
                <span>{T.cols.name}</span>
                <span />
                <span>{he.fields.phone}</span>
                <span>{he.fields.red_phone}</span>
                <span />
              </div>
              {g.rows.map((e) => (
                <Row key={`${e.kind}-${e.id}`} e={e} canEdit={can.edit} />
              ))}
            </section>
          ))}
        </div>
      )}
    </Stack>
  );
}
