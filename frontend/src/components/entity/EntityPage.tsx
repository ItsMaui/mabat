import { useMemo, useState, type ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  Center,
  Checkbox,
  Drawer,
  Group,
  Loader,
  Paper,
  ScrollArea,
  Select,
  Stack,
  Table,
  Tabs,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import { useForm } from "@mantine/form";
import { notifications } from "@mantine/notifications";
import { IconPlus, IconSearch } from "@tabler/icons-react";
import type { Row } from "../../api";
import { describeError } from "../../errors";
import { ExportButton } from "../ExportButton";
import { fmtDateTime } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import { useList, useSave } from "../../hooks";
import { FormFields, validateFields, type FieldDef, type Values } from "./FormFields";
import { HistoryTab } from "./HistoryTab";

export interface Column<T> {
  key: string;
  label?: string;
  render?: (row: T) => ReactNode;
  width?: number;
  /** Excel value; default: see cellText */
  text?: (row: T) => string | number | null;
}

const ISO_DT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** A column's plain value for the Excel export: `text`, else what `render` shows when it is plain text,
 *  else the field itself — `x_id` reads `x_name`,
 *  enums their Hebrew label, booleans yes / no, timestamps DD/MM/YYYY HH:MM. */
function cellText<T extends Row>(c: Column<T>, row: T): string | number | null {
  if (c.text) return c.text(row);
  const shown = c.render?.(row);
  if (typeof shown === "string" || typeof shown === "number") return shown;
  const r = row as unknown as Record<string, unknown>;
  const v = c.key.endsWith("_id") && `${c.key.slice(0, -3)}_name` in r ? r[`${c.key.slice(0, -3)}_name`] : r[c.key];
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? he.export.yes : he.export.no;
  if (typeof v === "number") return v;
  if (typeof v !== "string") return null;
  if (he.enums[c.key]?.[v]) return he.enums[c.key][v];
  return ISO_DT.test(v) ? fmtDateTime(v) : v;
}

export interface Filter<T> {
  key: string;
  label: string;
  options: { value: string; label: string }[];
  get: (row: T) => string | null;
}

export interface EntityConfig<T extends Row> {
  path: string; // API path, e.g. "/sites"
  auditType: string; // audit_log.entity_type (table name)
  title: string;
  singular: string;
  feminine?: boolean; // Hebrew gender of `singular` ("יחידה חדשה")
  columns: Column<T>[];
  searchText: (row: T) => string;
  sort?: (a: T, b: T) => number; // default: server order
  filters?: Filter<T>[];
  fields: (editing: T | null) => FieldDef[];
  initial: (editing: T | null) => Values;
  toBody?: (values: Values, editing: T | null) => Record<string, unknown>;
  canWrite: boolean;
  /** Extra section under the edit form (e.g. photo upload). */
  extra?: (row: T) => ReactNode;
  headerExtra?: ReactNode;
  /** Extra drawer tabs for an existing record, between the details and the history (e.g. the timeline). */
  tabs?: { value: string; label: string; render: (row: T) => ReactNode }[];
  /** Overview above the list (e.g. counts), from the active rows; it may set the list's filters. */
  summary?: (ctx: SummaryContext<T>) => ReactNode;
}

export interface SummaryContext<T> {
  rows: T[];
  filters: Record<string, string | null>;
  setFilters: (f: Record<string, string | null>) => void;
}

export function EntityPage<T extends Row>({ config }: { config: EntityConfig<T> }) {
  const can = useCan();
  const writable = config.canWrite && can.edit; // a viewer reads only (spec 4.9)
  const { data: rows, isLoading } = useList<T>(config.path);
  const [search, setSearch] = useState("");
  const [filterValues, setFilterValues] = useState<Record<string, string | null>>({});
  const [showInactive, setShowInactive] = useState(false);
  // ?open=<id> (from the audit log) opens that record's drawer
  const [searchParams] = useSearchParams();
  const [drawer, setDrawer] = useState<{ open: boolean; id: string | null }>(() => {
    const id = searchParams.get("open");
    return { open: Boolean(id), id };
  });

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const out = (rows ?? []).filter(
      (r) =>
        (showInactive || r.is_active) &&
        (!q || config.searchText(r).toLowerCase().includes(q)) &&
        (config.filters ?? []).every((f) => !filterValues[f.key] || f.get(r) === filterValues[f.key]),
    );
    return config.sort ? [...out].sort(config.sort) : out;
  }, [rows, search, filterValues, showInactive, config]);

  const editing = drawer.id ? (rows ?? []).find((r) => r.id === drawer.id) ?? null : null;

  return (
    <Stack gap="md">
      <Group justify="space-between">
        <Group gap="sm">
          <Title order={2} fz={24}>{config.title}</Title>
          <Text c="dimmed" size="sm">
            {he.common.rows(visible.length)}
          </Text>
        </Group>
        <Group gap="sm">
          {config.headerExtra}
          <ExportButton
            name={config.title}
            rows={visible}
            cols={[
              ...config.columns.map((c) => ({ header: c.label ?? he.fields[c.key] ?? c.key, value: (r: T) => cellText(c, r) })),
              { header: he.fields.status, value: (r: T) => (r.is_active ? he.common.active : he.common.inactive) },
            ]}
          />
          {writable && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setDrawer({ open: true, id: null })}>
              {he.common.newItem(config.singular, config.feminine)}
            </Button>
          )}
        </Group>
      </Group>

      {config.summary && rows &&
        config.summary({
          rows: rows.filter((r) => r.is_active),
          filters: filterValues,
          setFilters: (f) => setFilterValues((s) => ({ ...s, ...f })),
        })}

      <Group gap="sm" align="end">
        <TextInput
          placeholder={he.common.search}
          leftSection={<IconSearch size={16} />}
          value={search}
          onChange={(e) => setSearch(e.currentTarget.value)}
          w={260}
        />
        {(config.filters ?? []).map((f) => (
          <Select
            key={f.key}
            placeholder={f.label}
            data={f.options}
            value={filterValues[f.key] ?? null}
            onChange={(v) => setFilterValues((s) => ({ ...s, [f.key]: v }))}
            clearable
            searchable
            w={180}
          />
        ))}
        <Checkbox
          label={he.common.showInactive}
          checked={showInactive}
          onChange={(e) => setShowInactive(e.currentTarget.checked)}
          mb={8}
        />
      </Group>

      <Paper withBorder>
        {isLoading ? (
          <Center p="xl">
            <Loader />
          </Center>
        ) : (
          <ScrollArea>
            <Table highlightOnHover verticalSpacing="xs" striped>
              <Table.Thead>
                <Table.Tr>
                  {config.columns.map((c) => (
                    <Table.Th key={c.key} w={c.width}>
                      {c.label ?? he.fields[c.key] ?? c.key}
                    </Table.Th>
                  ))}
                  <Table.Th w={90}>{he.fields.status}</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {visible.map((r) => (
                  <Table.Tr
                    key={r.id}
                    style={{ cursor: "pointer", opacity: r.is_active ? 1 : 0.5 }}
                    onClick={() => setDrawer({ open: true, id: r.id })}
                  >
                    {config.columns.map((c) => (
                      <Table.Td key={c.key}>
                        {c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? "—")}
                      </Table.Td>
                    ))}
                    <Table.Td>
                      <Badge variant="light" color={r.is_active ? "teal" : "gray"} size="sm">
                        {r.is_active ? he.common.active : he.common.inactive}
                      </Badge>
                    </Table.Td>
                  </Table.Tr>
                ))}
                {!visible.length && (
                  <Table.Tr>
                    <Table.Td colSpan={config.columns.length + 1}>
                      <Text c="dimmed" ta="center" py="md">
                        {he.common.noRows}
                      </Text>
                    </Table.Td>
                  </Table.Tr>
                )}
              </Table.Tbody>
            </Table>
          </ScrollArea>
        )}
      </Paper>

      <Drawer
        opened={drawer.open}
        onClose={() => setDrawer({ open: false, id: null })}
        position="left"
        size="lg"
        title={
          <Text fw={700} size="lg">
            {editing ? he.common.editItem(config.singular) : he.common.newItem(config.singular, config.feminine)}
          </Text>
        }
      >
        {drawer.open && (!drawer.id || editing) && (
          <EntityEditor
            key={drawer.id ?? "new"}
            config={config}
            editing={editing}
            onSaved={(row, created) => (created ? setDrawer({ open: true, id: row.id }) : undefined)}
          />
        )}
      </Drawer>
    </Stack>
  );
}

function EntityEditor<T extends Row>({
  config,
  editing,
  onSaved,
}: {
  config: EntityConfig<T>;
  editing: T | null;
  onSaved: (row: T, created: boolean) => void;
}) {
  const can = useCan();
  const writable = config.canWrite && can.edit;
  const fields = config.fields(editing);
  // Controlled mode: re-renders on change, so `visible` conditions update live.
  const form = useForm<Values>({ mode: "controlled", initialValues: config.initial(editing), validate: validateFields(fields) });
  const save = useSave<T>(config.path);

  const run = (body: Record<string, unknown>, okMsg = he.common.saved) =>
    save.mutate(
      { id: editing?.id, body },
      {
        onSuccess: (row) => {
          notifications.show({ color: "teal", message: okMsg });
          form.resetDirty();
          onSaved(row, !editing);
        },
        onError: (err) => {
          const { field, message } = describeError(err);
          if (field && fields.some((f) => f.key === field)) form.setFieldError(field, message);
          else notifications.show({ color: "red", message });
        },
      },
    );

  const submit = form.onSubmit((values) => run(config.toBody ? config.toBody(values, editing) : values));

  const details = (
    <form onSubmit={submit}>
      <fieldset disabled={!writable} style={{ border: 0, padding: 0, margin: 0 }}>
        <Stack>
          <FormFields fields={fields} form={form} />
          {writable && (
            <Group justify="space-between" mt="sm">
              <Button type="submit" loading={save.isPending}>
                {he.common.save}
              </Button>
              {editing && (
                <Button
                  variant="light"
                  color={editing.is_active ? "red" : "teal"}
                  onClick={() => run({ is_active: !editing.is_active })}
                >
                  {editing.is_active ? he.common.deactivate : he.common.activate}
                </Button>
              )}
            </Group>
          )}
        </Stack>
      </fieldset>
    </form>
  );

  if (!editing) return details;
  return (
    <Tabs defaultValue="details">
      <Tabs.List mb="md">
        <Tabs.Tab value="details">{he.common.details}</Tabs.Tab>
        {config.tabs?.map((t) => (
          <Tabs.Tab key={t.value} value={t.value}>
            {t.label}
          </Tabs.Tab>
        ))}
        <Tabs.Tab value="history">{he.common.history}</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="details">
        <Stack>
          {details}
          {config.extra?.(editing)}
        </Stack>
      </Tabs.Panel>
      {config.tabs?.map((t) => (
        <Tabs.Panel key={t.value} value={t.value}>
          {t.render(editing)}
        </Tabs.Panel>
      ))}
      <Tabs.Panel value="history">
        <HistoryTab entityType={config.auditType} entityId={editing.id} />
      </Tabs.Panel>
    </Tabs>
  );
}
