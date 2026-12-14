import { Button, Group, Modal, Select, Stack, TextInput, Textarea } from "@mantine/core";
import { DateInput } from "@mantine/dates";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, post, type Constraint, type Person } from "../../api";
import { useMe } from "../../auth";
import { describeError } from "../../errors";
import { dayToDate, isoDay, localParts } from "../../format";
import { he } from "../../he";
import { toOptions, useList } from "../../hooks";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

interface Values {
  person_id: string | null;
  from_day: Date | null;
  from_time: string;
  to_day: Date | null;
  to_time: string;
  reason: string;
}

export function ConstraintModal({
  opened,
  onClose,
  editing,
  defaultDay,
}: {
  opened: boolean;
  onClose: () => void;
  editing: Constraint | null;
  defaultDay: string;
}) {
  const { data: me } = useMe();
  const { data: people } = useList<Person>("/people");
  const qc = useQueryClient();
  const operators = toOptions(
    people?.filter((p) => p.category === "shift_operator"),
    (p) => p.full_name,
    editing?.person_id,
  );
  const myself = operators.some((o) => o.value === me?.person.id) ? me!.person.id : null;
  const from = editing ? localParts(editing.starts_at) : { date: defaultDay, time: "08:00" };
  const to = editing ? localParts(editing.ends_at) : { date: defaultDay, time: "20:00" };

  const form = useForm<Values>({
    initialValues: {
      person_id: editing?.person_id ?? myself,
      from_day: dayToDate(from.date),
      from_time: from.time,
      to_day: dayToDate(to.date),
      to_time: to.time,
      reason: editing?.reason ?? "",
    },
    validate: {
      person_id: (v) => (v ? null : he.common.required),
      from_day: (v) => (v ? null : he.common.required),
      to_day: (v) => (v ? null : he.common.required),
      from_time: (v) => (TIME_RE.test(v) ? null : he.common.invalidTime),
      to_time: (v, all) => {
        if (!TIME_RE.test(v)) return he.common.invalidTime;
        if (all.from_day && all.to_day && `${isoDay(all.to_day)}T${v}` <= `${isoDay(all.from_day)}T${all.from_time}`)
          return he.constraints.endBeforeStart;
        return null;
      },
    },
  });

  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ["shifts"] });
    notifications.show({ color: "teal", message: msg });
    onClose();
  };
  const fail = (e: unknown) => {
    const { field, message } = describeError(e);
    if (field === "person_id") form.setFieldError("person_id", message);
    else notifications.show({ color: "red", message });
  };

  const save = useMutation({
    mutationFn: (v: Values) => {
      // naive local times: the server reads them as Israel time
      const body = {
        person_id: v.person_id,
        starts_at: `${isoDay(v.from_day!)}T${v.from_time}`,
        ends_at: `${isoDay(v.to_day!)}T${v.to_time}`,
        reason: v.reason.trim() || null,
      };
      return editing
        ? api<Constraint>(`/shift-constraints/${editing.id}`, { method: "PUT", body: JSON.stringify(body) })
        : post<Constraint>("/shift-constraints", body);
    },
    onSuccess: () => done(he.common.saved),
    onError: fail,
  });
  const remove = useMutation({
    mutationFn: () => api<void>(`/shift-constraints/${editing!.id}`, { method: "DELETE" }),
    onSuccess: () => done(he.constraints.deleted),
    onError: fail,
  });

  return (
    <Modal opened={opened} onClose={onClose} title={editing ? he.constraints.edit : he.constraints.add} centered>
      <form onSubmit={form.onSubmit((v) => save.mutate(v))}>
        <Stack>
          <Select label={he.constraints.person} data={operators} searchable withAsterisk {...form.getInputProps("person_id")} />
          <Group grow align="start">
            <DateInput label={he.constraints.from} valueFormat="DD/MM/YYYY" locale="he" firstDayOfWeek={0} withAsterisk {...form.getInputProps("from_day")} />
            <TextInput label={he.constraints.fromTime} dir="ltr" placeholder="HH:MM" maxLength={5} withAsterisk {...form.getInputProps("from_time")} />
          </Group>
          <Group grow align="start">
            <DateInput label={he.constraints.to} valueFormat="DD/MM/YYYY" locale="he" firstDayOfWeek={0} withAsterisk {...form.getInputProps("to_day")} />
            <TextInput label={he.constraints.toTime} dir="ltr" placeholder="HH:MM" maxLength={5} withAsterisk {...form.getInputProps("to_time")} />
          </Group>
          <Textarea label={he.constraints.reason} autosize minRows={2} maxLength={300} {...form.getInputProps("reason")} />
          <Group justify="space-between">
            <Button type="submit" loading={save.isPending}>
              {he.common.save}
            </Button>
            {editing && (
              <Button variant="light" color="red" onClick={() => remove.mutate()} loading={remove.isPending}>
                {he.constraints.delete}
              </Button>
            )}
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
