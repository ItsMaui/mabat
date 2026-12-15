import { Button, Group, Modal, Select, SimpleGrid, Stack, Text, TextInput, Textarea } from "@mantine/core";
import { DateInput } from "@mantine/dates";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, post, type Equipment, type Incident, type IncidentDetail, type Site } from "../../api";
import { describeError } from "../../errors";
import { dayToDate, isoDay, localParts } from "../../format";
import { he } from "../../he";
import { toOptions, useList } from "../../hooks";
import { equipmentLabel } from "./shared";

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

interface Values {
  site_id: string | null;
  equipment_id: string | null;
  description: string;
  day: Date | null;
  time: string;
}

function initial(i: Incident | null): Values {
  const at = localParts(i ? i.opened_at : new Date());
  return {
    site_id: i?.site?.id ?? null,
    equipment_id: i?.equipment?.id ?? null,
    description: i?.description ?? "",
    day: dayToDate(at.date),
    time: at.time,
  };
}

export function IncidentForm({
  editing,
  onClose,
  onSaved,
}: {
  editing: Incident | null;
  onClose: () => void;
  onSaved: (i: Incident) => void;
}) {
  const qc = useQueryClient();
  const { data: sites } = useList<Site>("/sites");
  const { data: equipment } = useList<Equipment>("/equipment");
  const form = useForm<Values>({
    initialValues: initial(editing),
    validate: {
      site_id: (v, all) => (v || all.equipment_id ? null : he.incidents.siteOrEquipment),
      equipment_id: (v, all) => (v || all.site_id ? null : " "),
      description: (v) => (v.trim() ? null : he.common.required),
      day: (v) => (v ? null : he.common.required),
      time: (v) => (TIME_RE.test(v) ? null : he.common.invalidTime),
    },
  });

  const save = useMutation({
    mutationFn: (v: Values) => {
      const body = {
        site_id: v.site_id,
        equipment_id: v.equipment_id,
        description: v.description.trim(),
        opened_at: `${isoDay(v.day!)}T${v.time}`,
      };
      return editing
        ? api<IncidentDetail>(`/incidents/${editing.id}`, { method: "PUT", body: JSON.stringify(body) })
        : post<IncidentDetail>("/incidents", body);
    },
    onSuccess: (d) => {
      qc.setQueryData(["incidents", "one", d.id], d);
      qc.invalidateQueries({ queryKey: ["incidents", "list"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      notifications.show({ color: "teal", message: editing ? he.incidents.saved : he.incidents.created });
      onSaved(d);
      onClose();
    },
    onError: (e) => {
      const { field, message } = describeError(e);
      const target = { site_id: "site_id", equipment_id: "equipment_id", description: "description", opened_at: "time" }[
        field ?? ""
      ];
      if (target) form.setFieldError(target, message);
      else notifications.show({ color: "red", autoClose: 8000, message });
    },
  });

  const eqOptions = toOptions(equipment, (e) => equipmentLabel(e) + (e.status === "down" ? ` · ${he.enums.status.down}` : ""), editing?.equipment?.id);

  return (
    <Modal
      opened
      onClose={onClose}
      size={620}
      title={
        <Text fw={700} size="lg">
          {editing ? he.incidents.edit : he.incidents.new}
        </Text>
      }
    >
      <form onSubmit={form.onSubmit((v) => save.mutate(v))}>
        <Stack gap="md">
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <Select
              label={he.incidents.site}
              data={toOptions(sites, (s) => s.name, editing?.site?.id)}
              searchable
              clearable
              data-autofocus
              {...form.getInputProps("site_id")}
            />
            <Select
              label={he.incidents.equipment}
              data={eqOptions}
              searchable
              clearable
              {...form.getInputProps("equipment_id")}
            />
          </SimpleGrid>
          {!form.errors.site_id && (
            <Text size="xs" c="dimmed" mt={-10}>
              {he.incidents.siteOrEquipment}
            </Text>
          )}
          <Textarea
            label={he.incidents.description}
            withAsterisk
            autosize
            minRows={3}
            maxRows={10}
            maxLength={4000}
            {...form.getInputProps("description")}
          />
          <Group gap="xs" align="end">
            <DateInput
              label={he.incidents.openedAt}
              description={editing ? undefined : he.incidents.openedAtHint}
              valueFormat="DD/MM/YYYY"
              locale="he"
              firstDayOfWeek={0}
              maxDate={new Date()}
              w={170}
              {...form.getInputProps("day")}
            />
            <TextInput
              dir="ltr"
              placeholder="HH:MM"
              maxLength={5}
              w={90}
              aria-label={he.incidents.openedAt}
              {...form.getInputProps("time")}
            />
          </Group>
          <Group justify="flex-end" gap="xs">
            <Button variant="default" onClick={onClose}>
              {he.common.cancel}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {editing ? he.common.save : he.incidents.new}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
