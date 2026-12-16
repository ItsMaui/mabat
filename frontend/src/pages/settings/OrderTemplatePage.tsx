import { useEffect, useState } from "react";
import {
  ActionIcon,
  Alert,
  Button,
  Center,
  Checkbox,
  FileButton,
  Group,
  Loader,
  Select,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { IconArrowDown, IconArrowUp, IconInfoCircle, IconPhoto, IconPlus, IconTrash } from "@tabler/icons-react";
import { api, del, upload, type OrderField, type OrderFieldType, type OrderTemplate } from "../../api";
import { describeError } from "../../errors";
import { he } from "../../he";
import { OrderDocument } from "../orders/OrderDocument";
import { useOrderTemplates } from "../orders/OrdersPage";
import classes from "./OrderTemplatePage.module.css";

const TYPES: OrderFieldType[] = ["text", "date", "select", "textarea", "section"];
const newKey = () => `f_${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

/** Sample values for the preview: a field's own name stands in for its text. */
function sample(fields: OrderField[]): Record<string, string> {
  return Object.fromEntries(
    fields.map((f) => [
      f.key,
      f.type === "select" ? f.options[0] ?? "" : f.type === "date" ? "2026-01-01" : f.label ? `[${f.label}]` : "",
    ]),
  );
}

export function OrderTemplatePage() {
  const { data: templates, isLoading } = useOrderTemplates();
  if (isLoading)
    return (
      <Center p="xl">
        <Loader />
      </Center>
    );
  const t = templates?.[0];
  if (!t) return <Text c="dimmed">{he.orders.noTemplate}</Text>;
  return <TemplateEditor key={t.id} template={t} />;
}

function TemplateEditor({ template }: { template: OrderTemplate }) {
  const qc = useQueryClient();
  const [name, setName] = useState(template.name);
  const [fields, setFields] = useState<OrderField[]>(template.fields);
  const [removed, setRemoved] = useState(false);
  useEffect(() => setFields(template.fields), [template.fields]);

  const update = (i: number, patch: Partial<OrderField>) =>
    setFields((fs) =>
      fs.map((f, j) => {
        if (j === i) return { ...f, ...patch };
        // one banner field at most
        if (patch.banner) return { ...f, banner: false };
        return f;
      }),
    );
  const move = (i: number, d: -1 | 1) =>
    setFields((fs) => {
      const out = [...fs];
      [out[i], out[i + d]] = [out[i + d], out[i]];
      return out;
    });

  const save = useMutation({
    mutationFn: () =>
      api<OrderTemplate>(`/order-templates/${template.id}`, {
        method: "PUT",
        body: JSON.stringify({ name, fields }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["order-templates"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      setRemoved(false);
      notifications.show({ color: "teal", message: he.orderTemplate.saved });
    },
    onError: (e) => notifications.show({ color: "red", autoClose: 8000, message: describeError(e).message }),
  });

  const invalid = !name.trim() || fields.some((f) => !f.label.trim() || (f.type === "select" && !f.options.length));

  return (
    <Stack gap="md">
      <Group justify="space-between" align="end">
        <div>
          <Title order={2} fz={24}>
            {he.orderTemplate.title}
          </Title>
          <Text size="sm" c="dimmed" mt={4}>
            {he.orderTemplate.intro} {template.orders_count > 0 && `${he.orderTemplate.inUse(template.orders_count)}.`}
          </Text>
        </div>
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={invalid}>
          {he.common.save}
        </Button>
      </Group>

      <div className={classes.layout}>
        <Stack gap="sm">
          <TextInput label={he.orderTemplate.name} value={name} onChange={(e) => setName(e.currentTarget.value)} required w={320} />
          {removed && template.orders_count > 0 && (
            <Alert color="orange" variant="light" icon={<IconInfoCircle size={18} />}>
              {he.orderTemplate.removeWarn}
            </Alert>
          )}
          <LogoSlots template={template} />
          <Text fw={600} size="sm" mt="xs">
            {he.orderTemplate.fields}
          </Text>
          <ol className={classes.fields}>
            {fields.map((f, i) => (
              <li key={f.key} className={classes.field}>
                <div className={classes.order}>
                  <Tooltip label={he.orderTemplate.up}>
                    <ActionIcon variant="subtle" color="gray" size="sm" disabled={i === 0} onClick={() => move(i, -1)} aria-label={he.orderTemplate.up}>
                      <IconArrowUp size={15} />
                    </ActionIcon>
                  </Tooltip>
                  <Tooltip label={he.orderTemplate.down}>
                    <ActionIcon
                      variant="subtle"
                      color="gray"
                      size="sm"
                      disabled={i === fields.length - 1}
                      onClick={() => move(i, 1)}
                      aria-label={he.orderTemplate.down}
                    >
                      <IconArrowDown size={15} />
                    </ActionIcon>
                  </Tooltip>
                </div>
                <div className={classes.fieldBody}>
                  <Group gap="sm" align="end" wrap="wrap">
                    <TextInput
                      label={he.orderTemplate.label}
                      value={f.label}
                      onChange={(e) => update(i, { label: e.currentTarget.value })}
                      error={!f.label.trim() ? he.common.required : undefined}
                      maxLength={80}
                      style={{ flex: "1 1 180px" }}
                    />
                    <Select
                      label={he.orderTemplate.type}
                      data={TYPES.map((t) => ({ value: t, label: he.orderTemplate.types[t] }))}
                      value={f.type}
                      allowDeselect={false}
                      onChange={(v) =>
                        v && update(i, { type: v as OrderFieldType, ...(v !== "select" ? { options: [], banner: false } : {}) })
                      }
                      w={160}
                    />
                    <Checkbox
                      label={he.orderTemplate.required}
                      checked={f.required}
                      onChange={(e) => update(i, { required: e.currentTarget.checked })}
                      mb={8}
                    />
                    <Tooltip label={he.orderTemplate.remove}>
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        mb={4}
                        onClick={() => {
                          setFields((fs) => fs.filter((_, j) => j !== i));
                          setRemoved(true);
                        }}
                        disabled={fields.length === 1}
                        aria-label={he.orderTemplate.remove}
                      >
                        <IconTrash size={17} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                  {f.type === "select" && (
                    <Group gap="sm" align="end" mt="xs">
                      <TagsInput
                        label={he.orderTemplate.options}
                        placeholder={he.orderTemplate.optionsPlaceholder}
                        value={f.options}
                        onChange={(options) => update(i, { options: [...new Set(options.map((o) => o.trim()).filter(Boolean))] })}
                        error={!f.options.length ? he.common.required : undefined}
                        style={{ flex: "1 1 260px" }}
                      />
                      <Checkbox
                        label={he.orderTemplate.banner}
                        checked={f.banner}
                        onChange={(e) => update(i, { banner: e.currentTarget.checked })}
                        mb={8}
                      />
                    </Group>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <Button
            variant="light"
            leftSection={<IconPlus size={16} />}
            onClick={() => setFields((fs) => [...fs, { key: newKey(), label: "", type: "section", required: false, options: [], banner: false }])}
            style={{ alignSelf: "flex-start" }}
            disabled={fields.length >= 60}
          >
            {he.orderTemplate.add}
          </Button>
        </Stack>

        <aside className={classes.preview} aria-label={he.orderTemplate.preview}>
          <div className={classes.previewLabel}>{he.orderTemplate.preview}</div>
          <div className={classes.paper}>
            <OrderDocument template={{ ...template, fields }} title={he.orders.titlePlaceholder.replace("למשל: ", "")} content={sample(fields)} />
          </div>
        </aside>
      </div>
    </Stack>
  );
}

function LogoSlots({ template }: { template: OrderTemplate }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (side: "right" | "left", file: File | null) => {
    setBusy(side);
    try {
      if (file) await upload<OrderTemplate>(`/order-templates/${template.id}/logos/${side}`, file);
      else await del<OrderTemplate>(`/order-templates/${template.id}/logos/${side}`);
      qc.invalidateQueries({ queryKey: ["order-templates"] });
      notifications.show({ color: "teal", message: he.orderTemplate.logoSaved });
    } catch (e) {
      notifications.show({ color: "red", message: describeError(e).message });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div>
      <Text fw={600} size="sm">
        {he.orderTemplate.logos}
      </Text>
      <Text size="xs" c="dimmed" mb={6}>
        {he.orderTemplate.logosHint}
      </Text>
      <div className={classes.logoSlots}>
        {(["right", "left"] as const).map((side) => {
          const url = template.logos[side];
          return (
            <div key={side} className={classes.logoSlot}>
              <div className={classes.logoBox}>
                {url ? <img src={url} alt="" /> : <IconPhoto size={26} stroke={1.4} />}
              </div>
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  {side === "right" ? he.orderTemplate.logoRight : he.orderTemplate.logoLeft}
                </Text>
                <Group gap={4}>
                  <FileButton onChange={(f) => f && run(side, f)} accept="image/png,image/jpeg,image/webp">
                    {(props) => (
                      <Button {...props} size="xs" variant="light" loading={busy === side}>
                        {url ? he.orderTemplate.replace : he.orderTemplate.upload}
                      </Button>
                    )}
                  </FileButton>
                  {url && (
                    <Button size="xs" variant="subtle" color="red" onClick={() => run(side, null)} disabled={busy === side}>
                      {he.orderTemplate.removeLogo}
                    </Button>
                  )}
                </Group>
              </Stack>
            </div>
          );
        })}
      </div>
    </div>
  );
}
