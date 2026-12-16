import { useQuery } from "@tanstack/react-query";
import { Badge, Center, Group, Loader, Stack, Table, Text, Timeline } from "@mantine/core";
import { IconEdit, IconPlus, IconServer, IconTrash } from "@tabler/icons-react";
import { api, type AuditEntry, type AuditHistory } from "../../api";
import { fmtDateTime, fmtDay, fmtTime } from "../../format";
import { he } from "../../he";

// work_id / shift_id / incident_id: a child row (site, approval...) shown inside its parent's history
export const HIDDEN = new Set(["id", "created_at", "updated_at", "password_hash", "work_id", "shift_id", "incident_id"]);
export const ICONS = { insert: IconPlus, update: IconEdit, delete: IconTrash, system: IconServer };
export const COLORS = { insert: "teal", update: "night", delete: "red", system: "orange" };

export function formatValue(field: string, value: unknown, refs: Record<string, string>): string {
  if (value === null || value === undefined || value === "") return "—";
  if (Array.isArray(value)) return value.map((v) => formatValue(field, v, refs)).join(", ");
  if (typeof value === "object") return he.history.structured;
  if (typeof value === "boolean") return value ? he.common.yes : he.common.no;
  if (typeof value === "string") {
    if (refs[value]) return refs[value];
    const e = he.enums[field]?.[value];
    if (e) return e;
    if (/^\d\d:\d\d:\d\d$/.test(value)) return value.slice(0, 5);
    if (/^\d{4}-\d\d-\d\d$/.test(value)) return fmtDay(value);
    if (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(value)) return fmtDateTime(value);
    if (value === "[REDACTED]") return "••••";
  }
  return String(value);
}

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isDiffValue = (v: unknown): v is { old: unknown; new: unknown } =>
  isPlain(v) && "new" in v && Object.keys(v).every((k) => k === "old" || k === "new");

/**
 * Field rows of an entry. A JSON field holding values by key (an order's `content`) opens into one row per key
 * that changed, labelled from `labels` (e.g. the order template) or `he.fields`.
 */
function rowsOf(entry: AuditEntry): [string, unknown][] {
  const out: [string, unknown][] = [];
  for (const [k, v] of Object.entries(entry.changes ?? {})) {
    if (HIDDEN.has(k) && !(k === "password_hash" && entry.action === "update")) continue;
    if (isDiffValue(v) && isPlain(v.old ?? {}) && isPlain(v.new ?? {}) && (isPlain(v.old) || isPlain(v.new))) {
      const o = (v.old ?? {}) as Record<string, unknown>;
      const n = (v.new ?? {}) as Record<string, unknown>;
      for (const sub of new Set([...Object.keys(o), ...Object.keys(n)]))
        if (JSON.stringify(o[sub]) !== JSON.stringify(n[sub])) out.push([sub, { old: o[sub] ?? null, new: n[sub] ?? null }]);
    } else if (!isDiffValue(v) && isPlain(v) && k === "content") {
      out.push(...Object.entries(v));
    } else out.push([k, v]);
  }
  return out;
}

/** The changed fields as plain text lines ("field: old ← new"), for export. */
export function changesText(entry: AuditEntry, refs: Record<string, string>): string {
  return rowsOf(entry)
    .map(([field, v]) => {
      const label = he.fields[field] ?? field;
      return entry.action === "update" && isDiffValue(v)
        ? `${label}: ${formatValue(field, v.old, refs)} ← ${formatValue(field, v.new, refs)}`
        : `${label}: ${formatValue(field, v, refs)}`;
    })
    .join("\n");
}

export function ChangeRows({
  entry,
  refs,
  labels,
}: {
  entry: AuditEntry;
  refs: Record<string, string>;
  labels?: Record<string, string>;
}) {
  const rows = rowsOf(entry);
  if (!rows.length) return null;
  return (
    <Table withRowBorders={false} verticalSpacing={2} fz="sm" mt={4}>
      <Table.Tbody>
        {rows.map(([field, v]) => {
          const label = labels?.[field] ?? he.fields[field] ?? field;
          // a link row's update also carries its other key as a plain value (which approver / site)
          if (entry.action === "update" && isDiffValue(v)) {
            return (
              <Table.Tr key={field}>
                <Table.Td w={130} c="dimmed">
                  {label}
                </Table.Td>
                <Table.Td style={{ whiteSpace: "pre-wrap" }}>
                  <Text span td="line-through" c="dimmed" size="sm">
                    {formatValue(field, v.old, refs)}
                  </Text>
                  {" ← "}
                  <Text span fw={500} size="sm">
                    {formatValue(field, v.new, refs)}
                  </Text>
                </Table.Td>
              </Table.Tr>
            );
          }
          return (
            <Table.Tr key={field}>
              <Table.Td w={130} c="dimmed">
                {label}
              </Table.Td>
              <Table.Td style={{ whiteSpace: "pre-wrap" }}>{formatValue(field, v, refs)}</Table.Td>
            </Table.Tr>
          );
        })}
      </Table.Tbody>
    </Table>
  );
}

export function HistoryTab({
  entityType,
  entityId,
  labels,
}: {
  entityType: string;
  entityId: string;
  labels?: Record<string, string>;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ["history", entityType, entityId],
    queryFn: () => api<AuditHistory>(`/audit/${entityType}/${entityId}`),
  });
  if (isLoading)
    return (
      <Center p="xl">
        <Loader size="sm" />
      </Center>
    );
  if (!data?.entries.length) return <Text c="dimmed">{he.history.empty}</Text>;

  return (
    <Timeline bulletSize={26} lineWidth={2}>
      {data.entries.map((e) => {
        const Icon = ICONS[e.action];
        return (
          <Timeline.Item key={e.id} bullet={<Icon size={14} />} color={COLORS[e.action]}>
            <Stack gap={2}>
              <Group gap={6}>
                <Badge size="sm" variant="light" color={COLORS[e.action]}>
                  {he.history[e.action]}
                </Badge>
                {e.entity_type !== entityType && he.history.entities[e.entity_type] && (
                  <Badge size="sm" variant="outline" color="gray">
                    {he.history.entities[e.entity_type]}
                  </Badge>
                )}
                <Text size="sm" className="tabular">
                  {fmtDateTime(e.created_at)}
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                {he.history.by} {e.user_name ?? he.history.system_user}
                {e.shift_label &&
                  ` · ${he.history.inShift} ${e.shift_label}${e.shift_starts_at ? ` (${fmtTime(e.shift_starts_at)})` : ""}`}
              </Text>
              {e.message && <Text size="sm">{he.history.messages[e.message] ?? e.message}</Text>}
              <ChangeRows entry={e} refs={data.refs} labels={labels} />
            </Stack>
          </Timeline.Item>
        );
      })}
    </Timeline>
  );
}
