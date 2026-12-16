import { useEffect, useState } from "react";
import { Button, Center, Chip, Group, Loader, ScrollArea, Select, Stack, Text, Title } from "@mantine/core";
import { DatePickerInput, type DatesRangeValue } from "@mantine/dates";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { IconPlus } from "@tabler/icons-react";
import { api, type Equipment, type Incident, type Site } from "../../api";
import { fmtDateTime, isoDay } from "../../format";
import { ExportButton } from "../../components/ExportButton";
import type { XCol } from "../../export";
import { he } from "../../he";
import { useCan } from "../../auth";
import { toOptions, useList } from "../../hooks";
import list from "../works/Works.module.css";
import { IncidentDrawer } from "./IncidentDrawer";
import { IncidentForm } from "./IncidentForm";
import classes from "./Incidents.module.css";
import { ALL_STATUSES, IncidentBadge, OPEN_STATUSES, Subject, ageLevel, elapsed, equipmentLabel, shortWhen } from "./shared";

/** Re-render every minute so ages stay current. */
function useNow(intervalMs = 60_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}

export function IncidentsPage() {
  const can = useCan();
  const [range, setRange] = useState<DatesRangeValue>([null, null]);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [equipmentId, setEquipmentId] = useState<string | null>(null);
  const [statuses, setStatuses] = useState<string[]>(OPEN_STATUSES);
  const [searchParams] = useSearchParams();
  const [openId, setOpenId] = useState<string | null>(() => searchParams.get("open"));
  const [form, setForm] = useState<{ open: boolean; editing: Incident | null }>({ open: false, editing: null });
  const now = useNow();

  const params = new URLSearchParams();
  if (range[0]) params.set("date_from", isoDay(range[0]));
  if (range[1]) params.set("date_to", isoDay(range[1]));
  if (siteId) params.set("site_id", siteId);
  if (equipmentId) params.set("equipment_id", equipmentId);
  statuses.forEach((s) => params.append("status", s));
  const qs = params.toString();

  const { data, isLoading } = useQuery({
    queryKey: ["incidents", "list", qs],
    queryFn: () => api<Incident[]>(`/incidents?${qs}`),
    refetchInterval: 60_000,
    enabled: statuses.length > 0,
  });
  const { data: sites } = useList<Site>("/sites");
  const { data: equipment } = useList<Equipment>("/equipment");
  const filtered = Boolean(range[0] || siteId || equipmentId) || statuses.length !== OPEN_STATUSES.length;
  const rows = statuses.length ? data : [];

  return (
    <Stack gap="md">
      <div className={list.head}>
        <Title order={2} fz={24}>
          {he.incidents.title}
        </Title>
        {rows && <span className={list.count}>{he.common.rows(rows.length)}</span>}
        <Group gap="sm" className={list.newBtn}>
          <ExportButton name={he.incidents.title} cols={INCIDENT_COLS} rows={rows} />
          {can.edit && (
            <Button leftSection={<IconPlus size={18} />} onClick={() => setForm({ open: true, editing: null })}>
              {he.incidents.new}
            </Button>
          )}
        </Group>
      </div>

      <div className={list.filters}>
        <DatePickerInput
          type="range"
          label={he.incidents.filters.dates}
          value={range}
          onChange={setRange}
          valueFormat="DD/MM/YYYY"
          locale="he"
          firstDayOfWeek={0}
          clearable
          allowSingleDateInRange
          w={250}
        />
        <Select
          label={he.incidents.site}
          data={toOptions(sites, (s) => s.name)}
          value={siteId}
          onChange={setSiteId}
          searchable
          clearable
          w={180}
        />
        <Select
          label={he.incidents.equipment}
          data={toOptions(equipment, equipmentLabel)}
          value={equipmentId}
          onChange={setEquipmentId}
          searchable
          clearable
          w={200}
        />
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            {he.incidents.filters.status}
          </Text>
          <Chip.Group multiple value={statuses} onChange={setStatuses}>
            <Group gap={6}>
              {ALL_STATUSES.map((s) => (
                <Chip key={s} value={s} size="sm" variant="light">
                  {he.incidents.status[s]}
                </Chip>
              ))}
            </Group>
          </Chip.Group>
        </Stack>
        {filtered && (
          <Button
            variant="subtle"
            onClick={() => {
              setRange([null, null]);
              setSiteId(null);
              setEquipmentId(null);
              setStatuses(OPEN_STATUSES);
            }}
          >
            {he.incidents.filters.clear}
          </Button>
        )}
      </div>

      <div className={list.frame}>
        {isLoading && statuses.length ? (
          <Center p="xl">
            <Loader />
          </Center>
        ) : !rows?.length ? (
          <div className={list.empty}>{filtered ? he.incidents.none : he.incidents.noneOpen}</div>
        ) : (
          <ScrollArea>
            <table className={list.table} style={{ minWidth: 960 }}>
              <thead>
                <tr>
                  <th style={{ width: 170 }}>{he.incidents.age}</th>
                  <th style={{ width: 230 }}>
                    {he.incidents.site} / {he.incidents.equipment}
                  </th>
                  <th>{he.incidents.description}</th>
                  <th style={{ width: 170 }}>{he.incidents.filters.status}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <IncidentRow key={i.id} incident={i} now={now} onOpen={() => setOpenId(i.id)} />
                ))}
              </tbody>
            </table>
          </ScrollArea>
        )}
      </div>

      <IncidentDrawer
        incidentId={openId}
        onClose={() => setOpenId(null)}
        onEdit={(i) => setForm({ open: true, editing: i })}
      />
      {form.open && (
        <IncidentForm
          editing={form.editing}
          onClose={() => setForm({ open: false, editing: null })}
          onSaved={(i) => setOpenId(i.id)}
        />
      )}
    </Stack>
  );
}

function IncidentRow({ incident: i, now, onOpen }: { incident: Incident; now: number; onOpen: () => void }) {
  const closed = i.status === "closed";
  const cls = [list.row, i.status === "open" ? classes.rowOpen : "", closed ? list.rowDone : ""].join(" ");
  return (
    <tr
      className={cls}
      onClick={onOpen}
      tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onOpen())}
    >
      <td>
        <span className={classes.age} data-level={closed ? "closed" : ageLevel(i.opened_at, now)}>
          {elapsed(i.opened_at, i.closed_at, now)}
        </span>
        <div className={`${classes.opened} tabular`}>{fmtDateTime(i.opened_at)}</div>
      </td>
      <td>
        <Subject incident={i} />
      </td>
      <td>
        <div className={classes.desc}>{i.description}</div>
        {i.last_update && (
          <div className={classes.last}>
            <span className="tabular">{shortWhen(i.last_update.created_at)}</span>
            {i.last_update.author_name && ` · ${i.last_update.author_name}`}: {i.last_update.body}
          </div>
        )}
      </td>
      <td>
        <IncidentBadge status={i.status} />
      </td>
    </tr>
  );
}

const INCIDENT_COLS: XCol<Incident>[] = [
  { header: he.incidents.site, value: (i) => i.site?.name },
  { header: he.incidents.equipment, value: (i) => i.equipment?.name },
  { header: he.incidents.description, value: (i) => i.description },
  { header: he.incidents.filters.status, value: (i) => he.incidents.status[i.status] },
  { header: he.incidents.openedAt, value: (i) => fmtDateTime(i.opened_at) },
  { header: he.incidents.closedAt, value: (i) => (i.closed_at ? fmtDateTime(i.closed_at) : null) },
  { header: he.incidents.duration, value: (i) => elapsed(i.opened_at, i.closed_at) },
  { header: he.incidents.openedBy, value: (i) => i.opened_by_name },
  { header: he.incidents.lastUpdate, value: (i) => i.last_update?.body },
];
