import { Alert, Badge, Group, Stack, Tabs, Text } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { Navigate } from "react-router-dom";
import type { ReactNode } from "react";
import type {
  ApprovalRule,
  Approver,
  OutageType,
  Person,
  ShiftScheme,
  ShiftType,
  Site,
  UserAdmin,
} from "../../api";
import { useMe } from "../../auth";
import { EntityPage, type EntityConfig } from "../../components/entity/EntityPage";
import type { FieldDef } from "../../components/entity/FormFields";
import { fmtDateTime } from "../../format";
import { he } from "../../he";
import { toOptions, useList } from "../../hooks";

const enumOptions = (field: string) => Object.entries(he.enums[field]).map(([value, label]) => ({ value, label }));

export function RequireAdmin({ children }: { children: ReactNode }) {
  const { data: me } = useMe();
  if (!me?.is_admin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

// --- approval rules ----------------------------------------------------------
function useRulesConfig(): EntityConfig<ApprovalRule> {
  const { data: sites } = useList<Site>("/sites");
  const { data: outages } = useList<OutageType>("/outage-types");
  const { data: approvers } = useList<Approver>("/approvers");
  const approverLabel = (a: Approver) => `${a.unit_name} — ${a.contact_rank} ${a.contact_name}`;
  const target = (r: ApprovalRule) =>
    r.trigger === "site" ? r.site_name : r.trigger === "outage_type" ? r.outage_type_name : he.rules.anyClimbing;
  return {
    path: "/approval-rules",
    auditType: "approval_rules",
    title: he.rules.title,
    singular: he.rules.rule,
    canWrite: true,
    columns: [
      { key: "trigger", text: (r) => he.enums.trigger[r.trigger], render: (r) => <Badge variant="light">{he.enums.trigger[r.trigger]}</Badge> },
      { key: "target", label: he.rules.target, render: target },
      { key: "approver_id", render: (r) => r.approver_label },
    ],
    searchText: (r) => [target(r), r.approver_label, he.enums.trigger[r.trigger]].join(" "),
    filters: [
      { key: "trigger", label: he.fields.trigger, options: enumOptions("trigger"), get: (r) => r.trigger },
      { key: "approver", label: he.fields.approver_id, options: toOptions(approvers, approverLabel), get: (r) => r.approver_id },
    ],
    fields: (r) => [
      { key: "trigger", kind: "segmented", options: enumOptions("trigger"), required: true },
      {
        key: "site_id",
        kind: "select",
        required: true,
        options: toOptions(sites, (s) => s.name, r?.site_id),
        visible: (v) => v.trigger === "site",
      },
      {
        key: "outage_type_id",
        kind: "select",
        required: true,
        options: toOptions(outages, (o) => o.name, r?.outage_type_id),
        visible: (v) => v.trigger === "outage_type",
      },
      { key: "approver_id", kind: "select", required: true, options: toOptions(approvers, approverLabel, r?.approver_id) },
    ],
    initial: (r) => ({
      trigger: r?.trigger ?? "site",
      site_id: r?.site_id ?? null,
      outage_type_id: r?.outage_type_id ?? null,
      approver_id: r?.approver_id ?? null,
    }),
    toBody: (v) => ({
      ...v,
      site_id: v.trigger === "site" ? v.site_id : null,
      outage_type_id: v.trigger === "outage_type" ? v.outage_type_id : null,
    }),
  };
}

export function ApprovalRulesPage() {
  return (
    <Stack>
      <Alert icon={<IconInfoCircle />} color="night" variant="light">
        {he.rules.explain}
      </Alert>
      <EntityPage config={useRulesConfig()} />
    </Stack>
  );
}

// --- shift schemes / types ---------------------------------------------------
const hhmm = (t: string) => t.slice(0, 5);

function useShiftTypesConfig(): EntityConfig<ShiftType> {
  const { data: schemes } = useList<ShiftScheme>("/shift-schemes");
  return {
    path: "/shift-types",
    auditType: "shift_types",
    title: he.shiftSettings.types,
    singular: he.shiftSettings.type,
    canWrite: true,
    columns: [
      { key: "scheme_id", render: (t) => t.scheme_name },
      { key: "name" },
      {
        key: "hours",
        label: he.shiftSettings.hours,
        text: (t) => `${hhmm(t.start_time)}–${hhmm(t.end_time)}`,
        render: (t) => (
          <Group gap={6}>
            <Text size="sm" className="tabular">
              {hhmm(t.start_time)}–{hhmm(t.end_time)}
            </Text>
            {t.end_time <= t.start_time && (
              <Badge size="xs" variant="light" color="grape">
                {he.shiftSettings.crossesMidnight}
              </Badge>
            )}
          </Group>
        ),
      },
      { key: "sort_order" },
    ],
    searchText: (t) => `${t.scheme_name} ${t.name}`,
    sort: (a, b) => a.scheme_name.localeCompare(b.scheme_name) || a.sort_order - b.sort_order,
    filters: [{ key: "scheme", label: he.shiftSettings.scheme, options: toOptions(schemes, (s) => s.name), get: (t) => t.scheme_id }],
    fields: (t) => [
      { key: "scheme_id", kind: "select", required: true, options: toOptions(schemes, (s) => s.name, t?.scheme_id) },
      { key: "name", kind: "text", required: true },
      { key: "start_time", kind: "time", required: true },
      { key: "end_time", kind: "time", required: true, description: he.shiftSettings.crossesMidnight + ": סיום ≤ התחלה" },
      { key: "sort_order", kind: "number" },
    ],
    initial: (t) => ({
      scheme_id: t?.scheme_id ?? null,
      name: t?.name ?? "",
      start_time: t ? hhmm(t.start_time) : "",
      end_time: t ? hhmm(t.end_time) : "",
      sort_order: t?.sort_order ?? 0,
    }),
  };
}

const schemesConfig: EntityConfig<ShiftScheme> = {
  path: "/shift-schemes",
  auditType: "shift_schemes",
  title: he.shiftSettings.schemes,
  singular: he.shiftSettings.scheme,
  canWrite: true,
  columns: [{ key: "name" }],
  searchText: (s) => s.name,
  fields: () => [{ key: "name", kind: "text", required: true }],
  initial: (s) => ({ name: s?.name ?? "" }),
};

function ShiftTypes() {
  return <EntityPage config={useShiftTypesConfig()} />;
}

export function ShiftSettingsPage() {
  return (
    <Tabs defaultValue="types">
      <Tabs.List mb="md">
        <Tabs.Tab value="types">{he.shiftSettings.types}</Tabs.Tab>
        <Tabs.Tab value="schemes">{he.shiftSettings.schemes}</Tabs.Tab>
      </Tabs.List>
      <Tabs.Panel value="types">
        <ShiftTypes />
      </Tabs.Panel>
      <Tabs.Panel value="schemes">
        <EntityPage config={schemesConfig} />
      </Tabs.Panel>
    </Tabs>
  );
}

// --- users -------------------------------------------------------------------
const ROLE_COLORS: Record<string, string> = { viewer: "gray", editor: "blue", approver: "teal", admin: "grape" };
const ROLE_FIELD: FieldDef = {
  key: "role",
  kind: "select",
  label: he.users.role,
  required: true,
  options: (["viewer", "editor", "approver", "admin"] as const).map((r) => ({
    value: r,
    label: `${he.users.roles[r]} – ${he.users.roleHints[r]}`,
  })),
};
function useUsersConfig(): EntityConfig<UserAdmin> {
  const { data: people } = useList<Person>("/people");
  const withoutUser = toOptions(
    people?.filter((p) => !p.username),
    (p) => `${p.rank} ${p.full_name} (${he.enums.category[p.category]})`,
  );
  return {
    path: "/users",
    auditType: "users",
    title: he.users.title,
    singular: he.users.user,
    canWrite: true,
    columns: [
      { key: "username", text: (u) => u.username, render: (u) => <span dir="ltr">{u.username}</span> },
      { key: "person_id", render: (u) => `${u.person_rank} ${u.person_name}` },
      { key: "category", render: (u) => he.enums.category[u.person_category] },
      {
        key: "role",
        label: he.users.role,
        text: (u) => he.users.roles[u.role],
        render: (u) => (
          <Badge color={ROLE_COLORS[u.role]} variant="light">
            {he.users.roles[u.role]}
          </Badge>
        ),
      },
      { key: "created_at", label: "נוצר", text: (u) => fmtDateTime(u.created_at), render: (u) => <span className="tabular">{fmtDateTime(u.created_at)}</span> },
    ],
    searchText: (u) => `${u.username} ${u.person_name}`,
    fields: (u) =>
      u
        ? [
            { key: "username", kind: "text", required: true, ltr: true },
            { key: "password", kind: "password", label: he.users.newPassword },
            ROLE_FIELD,
          ]
        : [
            { key: "person_id", kind: "select", required: true, options: withoutUser },
            { key: "username", kind: "text", required: true, ltr: true },
            { key: "password", kind: "password", required: true },
            ROLE_FIELD,
          ],
    initial: (u) => ({ person_id: null, username: u?.username ?? "", password: "", role: u?.role ?? "editor" }),
    toBody: (v, u) => {
      const body: Record<string, unknown> = { username: v.username, role: v.role };
      if (!u) body.person_id = v.person_id;
      if (v.password) body.password = v.password;
      return body;
    },
  };
}

export function UsersPage() {
  return <EntityPage config={useUsersConfig()} />;
}
