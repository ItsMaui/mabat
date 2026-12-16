import { useState } from "react";
import { Button, Chip, Group, Modal, Select, Stack, Text } from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import { notifications } from "@mantine/notifications";
import { useMutation } from "@tanstack/react-query";
import { IconDownload } from "@tabler/icons-react";
import { ApiError } from "../../api";
import { describeError } from "../../errors";
import { addDays, dayToDate, isoDay, localParts } from "../../format";
import { he } from "../../he";
import { useOrderTemplates } from "./OrdersPage";

/** Download the daily order (.pptx) for a day. The browser saves it under the server's file name. */
async function download(day: string, classification: string | null, template: string | null) {
  const qs = new URLSearchParams({ day });
  if (classification) qs.set("classification", classification);
  if (template) qs.set("template_id", template);
  const res = await fetch(`/api/daily-order?${qs}`, { credentials: "same-origin" });
  if (!res.ok) {
    let detail: unknown = res.statusText;
    try {
      detail = (await res.json()).detail;
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, detail);
  }
  const blob = await res.blob();
  const cd = res.headers.get("Content-Disposition") ?? "";
  const utf = /filename\*=UTF-8''([^;]+)/.exec(cd);
  const name = utf ? decodeURIComponent(utf[1]) : `daily-order-${day}.pptx`;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DailyOrderModal({ onClose }: { onClose: () => void }) {
  const today = localParts(new Date()).date;
  const tomorrow = addDays(today, 1);
  const [day, setDay] = useState(today);
  const { data: templates } = useOrderTemplates();
  const active = (templates ?? []).filter((t) => t.is_active);
  const [templateId, setTemplateId] = useState<string | null>(null);
  // the logos and the classification choices (its banner field, סיווג) come from one template
  const template = active.find((t) => t.id === templateId) ?? active[0];
  const options = template?.fields.find((f) => f.banner)?.options ?? [];
  const [classification, setClassification] = useState<string | null>(null);
  const missing = options.length > 0 && !(classification && options.includes(classification));

  const go = useMutation({
    mutationFn: () => download(day, classification, template?.id ?? null),
    onSuccess: () => {
      notifications.show({ color: "teal", message: he.dailyOrder.downloaded });
      onClose();
    },
    onError: (e) => notifications.show({ color: "red", message: describeError(e).message }),
  });

  return (
    <Modal opened onClose={onClose} title={he.dailyOrder.title} centered>
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {he.dailyOrder.intro}
        </Text>
        <div>
          <Chip.Group value={day === today ? "today" : day === tomorrow ? "tomorrow" : ""} onChange={(v) => setDay(v === "today" ? today : tomorrow)}>
            <Group gap="xs" mb="xs">
              <Chip value="today">{he.dailyOrder.today}</Chip>
              <Chip value="tomorrow">{he.dailyOrder.tomorrow}</Chip>
            </Group>
          </Chip.Group>
          <DatePickerInput
            label={he.dailyOrder.day}
            value={dayToDate(day)}
            onChange={(d) => d && setDay(isoDay(d))}
            valueFormat="DD/MM/YYYY"
            locale="he"
            firstDayOfWeek={0}
          />
        </div>
        {active.length > 1 && (
          <Select
            label={he.orders.template}
            data={active.map((t) => ({ value: t.id, label: t.name }))}
            value={template?.id ?? null}
            onChange={(v) => {
              setTemplateId(v);
              setClassification(null);
            }}
            allowDeselect={false}
            description={he.dailyOrder.template}
          />
        )}
        {options.length > 0 && (
          <Select
            label={he.orders.classification}
            data={options}
            value={classification}
            onChange={setClassification}
            required
            placeholder={he.dailyOrder.chooseClassification}
            description={he.dailyOrder.classificationHint}
          />
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            {he.common.cancel}
          </Button>
          <Button leftSection={<IconDownload size={16} />} onClick={() => go.mutate()} loading={go.isPending} disabled={missing}>
            {he.dailyOrder.download}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
