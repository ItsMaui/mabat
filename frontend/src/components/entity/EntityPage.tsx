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
          {writable && (
            <Button leftSection={<IconPlus size={16} />} onClick={() => setDrawer({ open: true, id: null })}>
              {he.common.newItem(config.singular, config.feminine)}
            </Button>
          )}
        </Group>
      </Group>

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
        <Tabs.Tab value="history">{he.common.history}</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="details">
        <Stack>
          {details}
          {config.extra?.(editing)}
        </Stack>
      </Tabs.Panel>
      <Tabs.Panel value="history">
        <HistoryTab entityType={config.auditType} entityId={editing.id} />
      </Tabs.Panel>
    </Tabs>
  );
}
