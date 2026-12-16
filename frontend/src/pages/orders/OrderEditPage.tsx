import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  Accordion,
  Badge,
  Button,
  Center,
  Group,
  Loader,
  Select,
  SimpleGrid,
  Text,
  TextInput,
  Textarea,
  Title,
} from "@mantine/core";
import { DatePickerInput } from "@mantine/dates";
import { modals } from "@mantine/modals";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconArrowRight, IconPrinter, IconTrash } from "@tabler/icons-react";
import { api, del, post, type Order, type OrderField, type OrderTemplate } from "../../api";
import { HistoryTab } from "../../components/entity/HistoryTab";
import { describeError } from "../../errors";
import { dayToDate, fmtDateTime, isoDay, localParts } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import classes from "./Orders.module.css";
import { useOrderTemplates } from "./OrdersPage";
import { isShort } from "./shared";

type Values = Record<string, string>;

export function OrderEditPage() {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const { data: order, isLoading } = useQuery({
    queryKey: ["orders", id],
    queryFn: () => api<Order>(`/orders/${id}`),
    enabled: !isNew,
  });
  const { data: templates } = useOrderTemplates();
  const [params] = useSearchParams();
  const active = templates?.filter((t) => t.is_active);
  // a new order: the template from ?template= (the list's picker), else the first active one
  const template = isNew
    ? active?.find((t) => t.id === params.get("template")) ?? active?.[0]
    : templates?.find((t) => t.id === order?.template_id);

  if ((!isNew && isLoading) || !templates)
    return (
      <Center p="xl">
        <Loader />
      </Center>
    );
  if (!template) return <Text c="dimmed">{he.orders.noTemplate}</Text>;
  return <Editor key={order?.id ?? `new-${template.id}`} template={template} order={isNew ? null : order ?? null} />;
}

function Editor({ template, order }: { template: OrderTemplate; order: Order | null }) {
  const navigate = useNavigate();
  const can = useCan();
  const qc = useQueryClient();
  const [title, setTitle] = useState(order?.title ?? "");
  const [values, setValues] = useState<Values>(() => {
    if (order) return { ...order.content };
    // a new order starts dated today
    const today = localParts(new Date()).date;
    return Object.fromEntries(template.fields.filter((f) => f.type === "date").map((f) => [f.key, today]));
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const set = (key: string, v: string) => {
    setValues((s) => ({ ...s, [key]: v }));
    setErrors((e) => ({ ...e, [key]: "" }));
    setDirty(true);
  };

  const save = useMutation({
    mutationFn: () => {
      const body = { template_id: template.id, title, content: values };
      return order ? api<Order>(`/orders/${order.id}`, { method: "PUT", body: JSON.stringify(body) }) : post<Order>("/orders", body);
    },
    onSuccess: (o) => {
      setDirty(false);
      qc.invalidateQueries({ queryKey: ["orders"] });
      qc.invalidateQueries({ queryKey: ["history"] });
      notifications.show({ color: "teal", message: order ? he.orders.saved : he.orders.created });
      if (!order) navigate(`/orders/${o.id}`, { replace: true });
    },
    onError: (e) => {
      const { field, message } = describeError(e);
      const key = field?.startsWith("content.") ? field.slice(8) : field;
      if (key && (key === "title" || template.fields.some((f) => f.key === key))) setErrors({ [key]: message });
      else notifications.show({ color: "red", autoClose: 8000, message });
    },
  });

  const remove = () =>
    modals.openConfirmModal({
      title: he.orders.deleteTitle,
      children: <Text size="sm">{he.orders.deleteBody(order!.title)}</Text>,
      labels: { confirm: he.common.delete, cancel: he.common.cancel },
      confirmProps: { color: "red" },
      onConfirm: async () => {
        try {
          await del(`/orders/${order!.id}`);
          qc.invalidateQueries({ queryKey: ["orders"] });
          notifications.show({ color: "teal", message: he.orders.deleted });
          navigate("/orders");
        } catch (e) {
          notifications.show({ color: "red", message: describeError(e).message });
        }
      },
    });

  // render fields in order: consecutive short fields share a two-column row
  const groups: OrderField[][] = [];
  for (const f of template.fields) {
    const prev = groups.at(-1);
    if (isShort(f) && prev && isShort(prev[0])) prev.push(f);
    else groups.push([f]);
  }
  let n = 0;

  return (
    <form
      className={classes.editor}
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // every missing required field at once, in Hebrew (the server checks again)
        const missing: Record<string, string> = {};
        if (!title.trim()) missing.title = he.common.required;
        for (const f of template.fields) if (f.required && !values[f.key]?.trim()) missing[f.key] = he.common.required;
        if (Object.keys(missing).length) return setErrors(missing);
        save.mutate();
      }}
    >
      <div className={classes.editorHead}>
        <Button component={Link} to="/orders" variant="subtle" color="gray" px={6} leftSection={<IconArrowRight size={18} />}>
          {he.orders.title}
        </Button>
        <Title order={2} fz={24}>
          {order ? he.orders.edit : he.orders.new}
        </Title>
        <Badge variant="light" color="gray" size="lg" radius="sm">
          {template.name}
        </Badge>
        {order && (
          <Text size="sm" c="dimmed">
            {he.orders.meta(order.created_by_name ?? "—", fmtDateTime(order.updated_at))}
          </Text>
        )}
      </div>

      <fieldset disabled={!can.edit} className={classes.sheet} style={{ margin: 0, minWidth: 0 }}>
        <TextInput
          label={he.orders.orderTitle}
          placeholder={he.orders.titlePlaceholder}
          value={title}
          onChange={(e) => {
            setTitle(e.currentTarget.value);
            setErrors((x) => ({ ...x, title: "" }));
            setDirty(true);
          }}
          error={errors.title || undefined}
          required
          size="md"
          maxLength={500}
          classNames={{ input: classes.titleInput }}
        />
        {groups.map((g) =>
          isShort(g[0]) ? (
            <SimpleGrid key={g[0].key} cols={{ base: 1, sm: 2 }} spacing="md" verticalSpacing="sm">
              {g.map((f) => (
                <FieldInput key={f.key} f={f} value={values[f.key] ?? ""} error={errors[f.key]} onChange={(v) => set(f.key, v)} />
              ))}
            </SimpleGrid>
          ) : (
            <FieldInput
              key={g[0].key}
              f={g[0]}
              n={g[0].type === "section" ? ++n : undefined}
              value={values[g[0].key] ?? ""}
              error={errors[g[0].key]}
              onChange={(v) => set(g[0].key, v)}
            />
          ),
        )}
      </fieldset>

      {order && (
        <Accordion variant="contained" radius="md" className={classes.history}>
          <Accordion.Item value="history">
            <Accordion.Control>{he.orders.history}</Accordion.Control>
            <Accordion.Panel>
              <HistoryTab entityType="orders" entityId={order.id} labels={Object.fromEntries(template.fields.map((f) => [f.key, f.label]))} />
            </Accordion.Panel>
          </Accordion.Item>
        </Accordion>
      )}

      <div className={classes.actions}>
        <Group gap="sm">
          {can.edit && (
            <Button type="submit" loading={save.isPending}>
              {he.common.save}
            </Button>
          )}
          {order && (
            <Button
              component={Link}
              to={`/orders/${order.id}/print`}
              variant="light"
              leftSection={<IconPrinter size={18} />}
              disabled={dirty}
            >
              {he.orders.print}
            </Button>
          )}
        </Group>
        {order && can.edit && (
          <Button variant="subtle" color="red" leftSection={<IconTrash size={16} />} onClick={remove}>
            {he.common.delete}
          </Button>
        )}
      </div>
    </form>
  );
}

function FieldInput({
  f,
  n,
  value,
  error,
  onChange,
}: {
  f: OrderField;
  n?: number;
  value: string;
  error?: string;
  onChange: (v: string) => void;
}) {
  const common = { label: n ? `${n}. ${f.label}` : f.label, required: f.required, error: error || undefined };
  switch (f.type) {
    case "select":
      return <Select {...common} data={f.options} value={value || null} onChange={(v) => onChange(v ?? "")} clearable={!f.required} />;
    case "date":
      return (
        <DatePickerInput
          {...common}
          value={value ? dayToDate(value) : null}
          onChange={(d) => onChange(d ? isoDay(d) : "")}
          valueFormat="DD/MM/YYYY"
          locale="he"
          firstDayOfWeek={0}
          clearable={!f.required}
        />
      );
    case "text":
      return <TextInput {...common} value={value} onChange={(e) => onChange(e.currentTarget.value)} maxLength={300} />;
    default:
      return (
        <Textarea
          {...common}
          value={value}
          onChange={(e) => onChange(e.currentTarget.value)}
          autosize
          minRows={f.type === "section" ? 3 : 2}
          maxLength={20000}
          classNames={f.type === "section" ? { label: classes.sectionLabel } : undefined}
        />
      );
  }
}
