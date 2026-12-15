import { useEffect, useState } from "react";
import {
  ActionIcon,
  Button,
  Group,
  Loader,
  Modal,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import { DateInput, DatePickerInput } from "@mantine/dates";
import { useForm } from "@mantine/form";
import { useDebouncedValue } from "@mantine/hooks";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconBolt, IconChecklist, IconPlus, IconTrash } from "@tabler/icons-react";
import { api, post, type ApproverRef, type OutageType, type Person, type Site, type Work } from "../../api";
import { describeError } from "../../errors";
import { dayToDate, isoDay, localParts } from "../../format";
import { he } from "../../he";
import { toOptions, useList } from "../../hooks";
import { hhmm, reasonText } from "./shared";
import classes from "./Works.module.css";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

interface OutageRow {
  key: number;
  outage_type_id: string | null;
  from_day: Date | null;
  from_time: string;
  to_day: Date | null;
  to_time: string;
}

interface Values {
  purpose: string;
  dates: [Date | null, Date | null];
  time_from: string;
  time_to: string;
  executor_id: string | null;
  site_ids: string[];
  climbing: Record<string, { on: boolean; height: number | string }>;
  outages: OutageRow[];
}

let nextKey = 1;

function initial(w: Work | null): Values {
  if (!w) {
    const today = dayToDate(localParts(new Date()).date);
    return {
      purpose: "",
      dates: [today, today],
      time_from: "08:00",
      time_to: "16:00",
      executor_id: null,
      site_ids: [],
      climbing: {},
      outages: [],
    };
  }
  return {
    purpose: w.purpose,
    dates: [dayToDate(w.date_from), dayToDate(w.date_to)],
    time_from: hhmm(w.time_from),
    time_to: hhmm(w.time_to),
    executor_id: w.executor.id,
    site_ids: w.sites.map((s) => s.site_id),
    climbing: Object.fromEntries(
      w.sites.map((s) => [s.site_id, { on: s.has_climbing, height: s.climb_height_m ?? "" }]),
    ),
    outages: w.outages.map((o) => {
      const a = localParts(o.starts_at);
      const b = localParts(o.ends_at);
      return {
        key: nextKey++,
        outage_type_id: o.outage_type_id,
        from_day: dayToDate(a.date),
        from_time: a.time,
        to_day: dayToDate(b.date),
        to_time: b.time,
      };
    }),
  };
}

export function WorkForm({
  editing,
  onClose,
  onSaved,
}: {
  editing: Work | null;
  onClose: () => void;
  onSaved: (w: Work) => void;
}) {
  const qc = useQueryClient();
  const { data: sites } = useList<Site>("/sites");
  const { data: people } = useList<Person>("/people");
  const { data: outageTypes } = useList<OutageType>("/outage-types");
  const form = useForm<Values>({
    initialValues: initial(editing),
    validate: {
      purpose: (v) => (v.trim() ? null : he.common.required),
      dates: (v) => (v[0] && v[1] ? null : he.common.required),
      time_from: (v) => (TIME_RE.test(v) ? null : he.common.invalidTime),
      time_to: (v, all) => (!TIME_RE.test(v) ? he.common.invalidTime : v === all.time_from ? he.errors.time_same : null),
      executor_id: (v) => (v ? null : he.common.required),
      site_ids: (v) => (v.length ? null : he.errors.sites_required),
      climbing: (v, all) => {
        const bad = all.site_ids.find((id) => v[id]?.on && !(Number(v[id].height) > 0));
        return bad ? he.errors.climb_height_required.replace("{name}", siteName(bad)) : null;
      },
      outages: {
        outage_type_id: (v) => (v ? null : he.common.required),
        from_day: (v) => (v ? null : he.common.required),
        to_day: (v) => (v ? null : he.common.required),
        from_time: (v) => (TIME_RE.test(v) ? null : he.common.invalidTime),
        to_time: (v) => (TIME_RE.test(v) ? null : he.common.invalidTime),
      },
    },
  });
  const siteName = (id: string) => sites?.find((s) => s.id === id)?.name ?? "";
  const v = form.values;

  // derived approvers, live while the form changes (read-only)
  const previewBody = {
    sites: v.site_ids.map((id) => ({ site_id: id, has_climbing: Boolean(v.climbing[id]?.on) })),
    outage_type_ids: v.outages.map((o) => o.outage_type_id).filter(Boolean),
  };
  const [debounced] = useDebouncedValue(JSON.stringify(previewBody), 250);
  const { data: approvers, isFetching } = useQuery({
    queryKey: ["works", "preview", debounced],
    queryFn: () => post<ApproverRef[]>("/works/approvers-preview", JSON.parse(debounced)),
    enabled: v.site_ids.length > 0 || previewBody.outage_type_ids.length > 0,
  });

  // keep outage defaults inside the work's dates
  const [first] = v.dates;
  useEffect(() => {
    if (!first) return;
    form.values.outages.forEach((o, i) => {
      if (!o.from_day) form.setFieldValue(`outages.${i}.from_day`, first);
      if (!o.to_day) form.setFieldValue(`outages.${i}.to_day`, first);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);

  const [submitAfter, setSubmitAfter] = useState(false);
  const save = useMutation({
    mutationFn: async (vals: Values) => {
      const body = {
        purpose: vals.purpose.trim(),
        date_from: isoDay(vals.dates[0]!),
        date_to: isoDay(vals.dates[1]!),
        time_from: vals.time_from,
        time_to: vals.time_to,
        executor_id: vals.executor_id,
        sites: vals.site_ids.map((id) => ({
          site_id: id,
          has_climbing: Boolean(vals.climbing[id]?.on),
          climb_height_m: vals.climbing[id]?.on ? Number(vals.climbing[id].height) : null,
        })),
        outages: vals.outages.map((o) => ({
          outage_type_id: o.outage_type_id,
          starts_at: `${isoDay(o.from_day!)}T${o.from_time}`,
          ends_at: `${isoDay(o.to_day!)}T${o.to_time}`,
        })),
      };
      const w = editing
        ? await api<Work>(`/works/${editing.id}`, { method: "PUT", body: JSON.stringify(body) })
        : await post<Work>("/works", body);
      return submitAfter && w.status === "draft"
        ? post<Work>(`/works/${w.id}/status`, { status: "pending_approval" })
        : w;
    },
    onSuccess: (w) => {
      qc.invalidateQueries({ queryKey: ["works"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      notifications.show({ color: "teal", message: editing ? he.works.saved : submitAfter ? he.works.statusChanged : he.works.created });
      onSaved(w);
      onClose();
    },
    onError: (e) => {
      const { field, message } = describeError(e);
      const target = { sites: "site_ids", date_to: "dates", time_to: "time_to", executor_id: "executor_id" }[field ?? ""];
      if (target) form.setFieldError(target, message);
      else notifications.show({ color: "red", autoClose: 8000, message });
    },
  });

  const isDraft = !editing || editing.status === "draft";
  const crosses = TIME_RE.test(v.time_from) && TIME_RE.test(v.time_to) && v.time_to < v.time_from;

  return (
    <Modal opened onClose={onClose} size={860} title={<Text fw={700} size="lg">{editing ? he.works.edit : he.works.new}</Text>}>
      <form onSubmit={form.onSubmit((vals) => save.mutate(vals))}>
        <Stack gap="md">
          <TextInput label={he.works.purpose} withAsterisk data-autofocus {...form.getInputProps("purpose")} />
          <SimpleGrid cols={{ base: 1, sm: 4 }}>
            <DatePickerInput
              type="range"
              label={he.works.dates}
              valueFormat="DD/MM/YYYY"
              locale="he"
              firstDayOfWeek={0}
              allowSingleDateInRange
              withAsterisk
              style={{ gridColumn: "span 2" }}
              {...form.getInputProps("dates")}
            />
            <TextInput label={he.fields.time_from} dir="ltr" placeholder="HH:MM" maxLength={5} withAsterisk {...form.getInputProps("time_from")} />
            <TextInput
              label={he.fields.time_to}
              dir="ltr"
              placeholder="HH:MM"
              maxLength={5}
              withAsterisk
              description={crosses ? he.works.crossesMidnight : undefined}
              {...form.getInputProps("time_to")}
            />
          </SimpleGrid>
          <Select
            label={he.works.executor}
            data={toOptions(people, (p) => `${p.full_name} · ${p.rank}`, editing?.executor.id)}
            searchable
            withAsterisk
            {...form.getInputProps("executor_id")}
          />

          <MultiSelect
            label={he.works.sites}
            data={toOptions(sites, (s) => s.name, null).concat(
              (editing?.sites ?? [])
                .filter((s) => !sites?.some((x) => x.id === s.site_id && x.is_active))
                .map((s) => ({ value: s.site_id, label: s.site_name })),
            )}
            searchable
            withAsterisk
            {...form.getInputProps("site_ids")}
          />
          {v.site_ids.length > 0 && (
            <Stack gap={6}>
              {v.site_ids.map((id) => {
                const c = v.climbing[id] ?? { on: false, height: "" };
                return (
                  <div key={id} className={classes.formSite}>
                    <Text fw={600} size="sm">
                      {siteName(id) || editing?.sites.find((s) => s.site_id === id)?.site_name}
                    </Text>
                    <Switch
                      label={he.works.climbing}
                      checked={c.on}
                      onChange={(e) => form.setFieldValue(`climbing.${id}`, { ...c, on: e.currentTarget.checked })}
                    />
                    <NumberInput
                      size="xs"
                      placeholder={he.works.height}
                      aria-label={he.works.height}
                      disabled={!c.on}
                      min={0.1}
                      max={99999}
                      decimalScale={1}
                      value={c.height}
                      onChange={(h) => form.setFieldValue(`climbing.${id}`, { ...c, height: h })}
                      error={c.on && !(Number(c.height) > 0) && form.errors.climbing ? " " : undefined}
                    />
                  </div>
                );
              })}
              {form.errors.climbing && (
                <Text size="xs" c="red">
                  {form.errors.climbing}
                </Text>
              )}
            </Stack>
          )}

          <Stack gap={8}>
            <Group gap={6}>
              <IconBolt size={17} />
              <Text fw={600} size="sm">
                {he.works.outages}
              </Text>
            </Group>
            {v.outages.map((o, i) => (
              <div key={o.key} className={classes.formOutage}>
                <Select
                  label={i === 0 ? he.works.outageType : undefined}
                  aria-label={he.works.outageType}
                  data={toOptions(outageTypes, (t) => t.name, o.outage_type_id)}
                  searchable
                  {...form.getInputProps(`outages.${i}.outage_type_id`)}
                />
                <Group gap={4} wrap="nowrap" align="end">
                  <DateInput
                    label={i === 0 ? he.works.from : undefined}
                    aria-label={he.works.from}
                    valueFormat="DD/MM"
                    locale="he"
                    firstDayOfWeek={0}
                    w={90}
                    {...form.getInputProps(`outages.${i}.from_day`)}
                  />
                  <TextInput dir="ltr" placeholder="HH:MM" maxLength={5} w={72} aria-label={he.fields.time_from} {...form.getInputProps(`outages.${i}.from_time`)} />
                </Group>
                <Group gap={4} wrap="nowrap" align="end">
                  <DateInput
                    label={i === 0 ? he.works.to : undefined}
                    aria-label={he.works.to}
                    valueFormat="DD/MM"
                    locale="he"
                    firstDayOfWeek={0}
                    w={90}
                    {...form.getInputProps(`outages.${i}.to_day`)}
                  />
                  <TextInput dir="ltr" placeholder="HH:MM" maxLength={5} w={72} aria-label={he.fields.time_to} {...form.getInputProps(`outages.${i}.to_time`)} />
                </Group>
                <Tooltip label={he.common.delete}>
                  <ActionIcon variant="subtle" color="red" size={36} onClick={() => form.removeListItem("outages", i)} aria-label={he.common.delete}>
                    <IconTrash size={17} />
                  </ActionIcon>
                </Tooltip>
              </div>
            ))}
            <Button
              variant="light"
              size="xs"
              style={{ alignSelf: "flex-start" }}
              leftSection={<IconPlus size={14} />}
              onClick={() =>
                form.insertListItem("outages", {
                  key: nextKey++,
                  outage_type_id: null,
                  from_day: v.dates[0],
                  from_time: TIME_RE.test(v.time_from) ? v.time_from : "08:00",
                  to_day: crosses && v.dates[0] ? dayToDate(isoDay(new Date(v.dates[0].getTime() + 86_400_000))) : v.dates[0],
                  to_time: TIME_RE.test(v.time_to) ? v.time_to : "16:00",
                })
              }
            >
              {he.works.addOutage}
            </Button>
          </Stack>

          <div className={classes.derived}>
            <Group gap={6} mb={6}>
              <IconChecklist size={17} />
              <Text fw={600} size="sm">
                {he.works.approvers}
              </Text>
              {isFetching && <Loader size={12} />}
              <Text size="xs" c="dimmed">
                {he.works.approversAuto}
              </Text>
            </Group>
            {!v.site_ids.length && !previewBody.outage_type_ids.length ? (
              <Text size="sm" c="dimmed">
                {he.works.pickToSeeApprovers}
              </Text>
            ) : approvers && approvers.length === 0 ? (
              <Text size="sm" c="dimmed">
                {he.works.noApprovers}
              </Text>
            ) : (
              <Stack gap={4}>
                {approvers?.map((a) => (
                  <Group key={a.approver_id} gap={8}>
                    <Text size="sm" fw={600}>
                      {a.unit_name}
                    </Text>
                    <Text size="sm" c="dimmed">
                      {a.contact_rank} {a.contact_name}
                    </Text>
                    <Group gap={4}>
                      {a.reasons.map((r, i) => (
                        <span key={i} className={classes.reason}>
                          {reasonText(r)}
                        </span>
                      ))}
                    </Group>
                  </Group>
                ))}
              </Stack>
            )}
          </div>

          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={onClose}>
              {he.common.cancel}
            </Button>
            {isDraft ? (
              <>
                <Button type="submit" variant="default" loading={save.isPending && !submitAfter} onClick={() => setSubmitAfter(false)}>
                  {he.works.saveDraft}
                </Button>
                <Button type="submit" loading={save.isPending && submitAfter} onClick={() => setSubmitAfter(true)}>
                  {he.works.saveSubmit}
                </Button>
              </>
            ) : (
              <Button type="submit" loading={save.isPending}>
                {he.common.save}
              </Button>
            )}
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
