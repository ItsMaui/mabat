import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Center,
  Checkbox,
  FileButton,
  Group,
  Loader,
  Menu,
  Modal,
  Select,
  Stack,
  TagsInput,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  IconArrowDown,
  IconArrowUp,
  IconCopy,
  IconDots,
  IconEye,
  IconEyeOff,
  IconInfoCircle,
  IconPhoto,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { api, del, post, upload, type OrderField, type OrderFieldType, type OrderTemplate } from "../../api";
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
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState<{ from: string | null } | null>(null);
  if (isLoading)
    return (
      <Center p="xl">
        <Loader />
      </Center>
    );
  const open = (id: string) => setParams({ open: id }, { replace: true });
  const t = templates?.find((x) => x.id === params.get("open")) ?? templates?.[0];
  return (
    <Stack gap="md">
      {creating && (
        <NewTemplateModal
          templates={templates ?? []}
          from={creating.from}
          onClose={() => setCreating(null)}
          onCreated={(n) => {
            setCreating(null);
            open(n.id);
          }}
        />
      )}
      <Group justify="space-between" align="end">
        <div>
          <Title order={2} fz={24}>
            {he.orderTemplate.title}
          </Title>
          <Text size="sm" c="dimmed" mt={4}>
            {he.orderTemplate.intro}
          </Text>
        </div>
        <Button variant="default" leftSection={<IconPlus size={16} />} onClick={() => setCreating({ from: null })}>
          {he.orderTemplate.new}
        </Button>
      </Group>
      {(templates?.length ?? 0) > 1 && (
        <div className={classes.picker} role="tablist" aria-label={he.orderTemplate.title}>
          {templates!.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={x.id === t?.id}
              className={classes.pick}
              data-active={x.id === t?.id || undefined}
              data-inactive={!x.is_active || undefined}
              onClick={() => open(x.id)}
            >
              <span className={classes.pickName}>{x.name}</span>
              <span className={classes.pickMeta}>
                {he.orderTemplate.counts(x.fields.length, x.orders_count)}
                {!x.is_active && (
                  <Badge size="xs" variant="light" color="gray" ms={6}>
                    {he.orderTemplate.inactive}
                  </Badge>
                )}
              </span>
            </button>
          ))}
        </div>
      )}
      {t ? (
        <TemplateEditor key={t.id} template={t} onDuplicate={() => setCreating({ from: t.id })} />
      ) : (
        <Text c="dimmed">{he.orders.noTemplate}</Text>
      )}
    </Stack>
  );
}

/** A new template: empty (one section) or a copy of an existing one (its fields and logos). */
function NewTemplateModal({
  templates,
  from,
  onClose,
  onCreated,
}: {
  templates: OrderTemplate[];
  from: string | null;
  onClose: () => void;
  onCreated: (t: OrderTemplate) => void;
}) {
  const qc = useQueryClient();
  const [base, setBase] = useState<string>(from ?? "");
  const src = templates.find((t) => t.id === base);
  const [name, setName] = useState(src ? he.orderTemplate.copyName(src.name) : "");
  const [error, setError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () =>
      post<OrderTemplate>("/order-templates", {
        name: name.trim(),
        fields: src ? src.fields : [{ key: "body", label: he.orderTemplate.emptyField, type: "section", required: false, options: [], banner: false }],
        copy_from: src?.id ?? null,
      }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["order-templates"] });
      notifications.show({ color: "teal", message: he.orderTemplate.created });
      onCreated(t);
    },
    onError: (e) => {
      const { field, message } = describeError(e);
      if (field === "name") setError(message);
      else notifications.show({ color: "red", message });
    },
  });
  return (
    <Modal opened onClose={onClose} title={src && from ? he.orderTemplate.duplicateTitle : he.orderTemplate.new} centered>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <Stack gap="md">
          <Select
            label={he.orderTemplate.base}
            data={[{ value: "", label: he.orderTemplate.baseEmpty }, ...templates.map((t) => ({ value: t.id, label: t.name }))]}
            value={base}
            allowDeselect={false}
            onChange={(v) => {
              const next = templates.find((t) => t.id === v);
              setBase(v ?? "");
              if (!name.trim() || templates.some((t) => name === he.orderTemplate.copyName(t.name)))
                setName(next ? he.orderTemplate.copyName(next.name) : "");
            }}
            description={src ? he.orderTemplate.baseCopyHint : he.orderTemplate.baseEmptyHint}
          />
          <TextInput
            label={he.orderTemplate.name}
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value);
              setError(null);
            }}
            error={error}
            required
            data-autofocus
            maxLength={200}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {he.common.cancel}
            </Button>
            <Button type="submit" loading={create.isPending} disabled={!name.trim()}>
              {he.orderTemplate.create}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function TemplateEditor({ template, onDuplicate }: { template: OrderTemplate; onDuplicate: () => void }) {
  const qc = useQueryClient();
  const [, setParams] = useSearchParams();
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

  const setActive = useMutation({
    mutationFn: (is_active: boolean) =>
      api<OrderTemplate>(`/order-templates/${template.id}`, {
        method: "PUT",
        body: JSON.stringify({ name: template.name, fields: template.fields, is_active }),
      }),
    onSuccess: (t) => {
      qc.invalidateQueries({ queryKey: ["order-templates"] });
      notifications.show({ color: "teal", message: t.is_active ? he.orderTemplate.activated : he.orderTemplate.deactivated });
    },
    onError: (e) => notifications.show({ color: "red", autoClose: 8000, message: describeError(e).message }),
  });

  const remove = () =>
    modals.openConfirmModal({
      title: he.orderTemplate.deleteTitle,
      children: <Text size="sm">{he.orderTemplate.deleteBody(template.name)}</Text>,
      labels: { confirm: he.common.delete, cancel: he.common.cancel },
      confirmProps: { color: "red" },
      onConfirm: async () => {
        try {
          await del(`/order-templates/${template.id}`);
          setParams({}, { replace: true });
          qc.invalidateQueries({ queryKey: ["order-templates"] });
          notifications.show({ color: "teal", message: he.orderTemplate.deleted });
        } catch (e) {
          notifications.show({ color: "red", autoClose: 8000, message: describeError(e).message });
        }
      },
    });

  const invalid = !name.trim() || fields.some((f) => !f.label.trim() || (f.type === "select" && !f.options.length));

  return (
    <Stack gap="md">
      <div className={classes.editorBar}>
        <TextInput
          label={he.orderTemplate.name}
          value={name}
          onChange={(e) => setName(e.currentTarget.value)}
          required
          w={320}
          maxLength={200}
        />
        <Text size="sm" c="dimmed" className={classes.usage}>
          {template.orders_count > 0 ? he.orderTemplate.inUse(template.orders_count) : he.orderTemplate.unused}
        </Text>
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon variant="default" size={36} aria-label={he.orderTemplate.actions}>
              <IconDots size={18} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item leftSection={<IconCopy size={16} />} onClick={onDuplicate}>
              {he.orderTemplate.duplicate}
            </Menu.Item>
            {template.is_active ? (
              <Menu.Item leftSection={<IconEyeOff size={16} />} onClick={() => setActive.mutate(false)}>
                {he.orderTemplate.deactivate}
              </Menu.Item>
            ) : (
              <Menu.Item leftSection={<IconEye size={16} />} onClick={() => setActive.mutate(true)}>
                {he.orderTemplate.activate}
              </Menu.Item>
            )}
            <Menu.Divider />
            <Tooltip label={he.orderTemplate.deleteUsed} disabled={template.orders_count === 0} position="left">
              <div>
                <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={remove} disabled={template.orders_count > 0}>
                  {he.orderTemplate.delete}
                </Menu.Item>
              </div>
            </Tooltip>
          </Menu.Dropdown>
        </Menu>
        <Button onClick={() => save.mutate()} loading={save.isPending} disabled={invalid}>
          {he.common.save}
        </Button>
      </div>
      {!template.is_active && (
        <Alert color="gray" variant="light" icon={<IconEyeOff size={18} />}>
          {he.orderTemplate.inactiveHint}
        </Alert>
      )}

      <div className={classes.layout}>
        <Stack gap="sm">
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
