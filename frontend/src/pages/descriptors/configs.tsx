import { Badge, Group, Text, Tooltip } from "@mantine/core";
import type {
  Approver,
  Equipment,
  EquipmentType,
  OutageType,
  Person,
  Site,
  Unit,
} from "../../api";
import type { EntityConfig } from "../../components/entity/EntityPage";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { leastUsedColor, OPERATOR_COLORS } from "../../colors";
import { he } from "../../he";
import { toOptions, useList, useSave } from "../../hooks";
import { PhotoSection } from "./PhotoSection";

const enumOptions = (field: string) => Object.entries(he.enums[field]).map(([value, label]) => ({ value, label }));
const nullIfEmpty = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const Ltr = ({ children }: { children: string | null }) => <span dir="ltr">{children ?? "—"}</span>;

export function usePeopleConfig(canWrite: boolean): EntityConfig<Person> {
  const { data: people } = useList<Person>("/people");
  return {
    path: "/people",
    auditType: "people",
    title: he.descriptors.people,
    singular: he.descriptors.person,
    canWrite,
    columns: [
      {
        key: "full_name",
        render: (p) => (
          <Group gap="xs" wrap="nowrap">
            <OperatorAvatar person={p} size={26} />
            <Text size="sm">{p.full_name}</Text>
          </Group>
        ),
      },
      { key: "rank" },
      {
        key: "category",
        render: (p) => (
          <Badge variant="light" color={p.category === "shift_operator" ? "night" : "gray"}>
            {he.enums.category[p.category]}
          </Badge>
        ),
      },
      { key: "service", render: (p) => he.enums.service[p.service] },
      { key: "phone", render: (p) => <Ltr>{p.phone}</Ltr> },
      { key: "personal_number", render: (p) => <Ltr>{p.personal_number}</Ltr> },
      { key: "red_phone", render: (p) => <Ltr>{p.red_phone}</Ltr> },
      { key: "username", label: he.people.user, render: (p) => <Ltr>{p.username}</Ltr> },
    ],
    searchText: (p) => [p.full_name, p.rank, p.phone, p.personal_number, p.red_phone, p.username].join(" "),
    filters: [
      { key: "category", label: he.fields.category, options: enumOptions("category"), get: (p) => p.category },
      { key: "service", label: he.fields.service, options: enumOptions("service"), get: (p) => p.service },
    ],
    fields: () => [
      { key: "category", kind: "segmented", options: enumOptions("category"), required: true },
      { key: "full_name", kind: "text", required: true },
      { key: "rank", kind: "text", required: true },
      { key: "phone", kind: "text", required: true, ltr: true },
      { key: "personal_number", kind: "text", required: true, ltr: true },
      { key: "service", kind: "segmented", options: enumOptions("service"), required: true },
      { key: "red_phone", kind: "text", ltr: true, visible: (v) => v.category === "other" },
      {
        key: "color",
        kind: "color",
        swatches: OPERATOR_COLORS,
        required: true,
        description: he.shifts.colorHint,
        visible: (v) => v.category === "shift_operator",
      },
    ],
    initial: (p) => ({
      category: p?.category ?? "shift_operator",
      full_name: p?.full_name ?? "",
      rank: p?.rank ?? "",
      phone: p?.phone ?? "",
      personal_number: p?.personal_number ?? "",
      service: p?.service ?? "regular",
      red_phone: p?.red_phone ?? "",
      color:
        p?.color ??
        leastUsedColor((people ?? []).filter((o) => o.category === "shift_operator" && o.is_active).map((o) => o.color)),
    }),
    toBody: (v) => ({
      ...v,
      red_phone: v.category === "other" ? nullIfEmpty(v.red_phone) : null,
      color: v.category === "shift_operator" ? v.color : null,
    }),
    extra: (p) => <PhotoSection person={p} canWrite={canWrite} />,
  };
}

const nameOnly = <T extends Unit | EquipmentType | OutageType>(
  path: string,
  auditType: string,
  title: string,
  singular: string,
  canWrite: boolean,
): EntityConfig<T> => ({
  path,
  auditType,
  title,
  singular,
  canWrite,
  columns: [{ key: "name" }],
  searchText: (r) => r.name,
  fields: () => [{ key: "name", kind: "text", required: true }],
  initial: (r) => ({ name: r?.name ?? "" }),
});

export const unitsConfig = (canWrite: boolean) =>
  nameOnly<Unit>("/units", "units", he.descriptors.units, he.descriptors.unit, canWrite);
export const equipmentTypesConfig = (canWrite: boolean) =>
  nameOnly<EquipmentType>(
    "/equipment-types",
    "equipment_types",
    he.descriptors.equipmentTypes,
    he.descriptors.equipmentType,
    canWrite,
  );
export const outageTypesConfig = (canWrite: boolean) =>
  nameOnly<OutageType>("/outage-types", "outage_types", he.descriptors.outageTypes, he.descriptors.outageType, canWrite);

export function useSitesConfig(canWrite: boolean): EntityConfig<Site> {
  const { data: units } = useList<Unit>("/units");
  return {
    path: "/sites",
    auditType: "sites",
    title: he.descriptors.sites,
    singular: he.descriptors.site,
    canWrite,
    columns: [{ key: "name" }, { key: "unit_id", render: (s) => s.unit_name }, { key: "grid_ref", render: (s) => <Ltr>{s.grid_ref}</Ltr> }],
    searchText: (s) => [s.name, s.unit_name, s.grid_ref].join(" "),
    filters: [{ key: "unit", label: he.fields.unit_id, options: toOptions(units, (u) => u.name), get: (s) => s.unit_id }],
    fields: (s) => [
      { key: "name", kind: "text", required: true },
      { key: "unit_id", kind: "select", required: true, options: toOptions(units, (u) => u.name, s?.unit_id) },
      { key: "grid_ref", kind: "text", required: true, ltr: true },
    ],
    initial: (s) => ({ name: s?.name ?? "", unit_id: s?.unit_id ?? null, grid_ref: s?.grid_ref ?? "" }),
  };
}

function EquipmentStatusBadge({ eq, canWrite }: { eq: Equipment; canWrite: boolean }) {
  const save = useSave<Equipment>("/equipment");
  const badge = (
    <Badge
      color={eq.status === "up" ? "teal" : "red"}
      variant="filled"
      style={{ cursor: canWrite ? "pointer" : undefined }}
      onClick={(e) => {
        if (!canWrite || save.isPending) return;
        e.stopPropagation();
        save.mutate({ id: eq.id, body: { status: eq.status === "up" ? "down" : "up" } });
      }}
    >
      {he.enums.status[eq.status]}
    </Badge>
  );
  return canWrite ? <Tooltip label={he.equipment.toggleStatus}>{badge}</Tooltip> : badge;
}

export function useEquipmentConfig(canWrite: boolean): EntityConfig<Equipment> {
  const { data: units } = useList<Unit>("/units");
  const { data: types } = useList<EquipmentType>("/equipment-types");
  return {
    path: "/equipment",
    auditType: "equipment",
    title: he.descriptors.equipment,
    singular: he.descriptors.equipmentItem,
    canWrite,
    columns: [
      { key: "type_id", render: (e) => e.type_name },
      { key: "serial_number", render: (e) => <Ltr>{e.serial_number}</Ltr> },
      { key: "status", label: he.enums.status.up + " / " + he.enums.status.down, render: (e) => <EquipmentStatusBadge eq={e} canWrite={canWrite} /> },
      { key: "unit_id", render: (e) => e.unit_name },
      { key: "grid_ref", render: (e) => <Ltr>{e.grid_ref}</Ltr> },
    ],
    searchText: (e) => [e.type_name, e.serial_number, e.unit_name, e.grid_ref].join(" "),
    filters: [
      { key: "type", label: he.fields.type_id, options: toOptions(types, (t) => t.name), get: (e) => e.type_id },
      { key: "status", label: he.fields.status, options: enumOptions("status"), get: (e) => e.status },
      { key: "unit", label: he.fields.unit_id, options: toOptions(units, (u) => u.name), get: (e) => e.unit_id },
    ],
    fields: (e) => [
      { key: "type_id", kind: "select", required: true, options: toOptions(types, (t) => t.name, e?.type_id) },
      { key: "serial_number", kind: "text", required: true, ltr: true },
      { key: "status", kind: "segmented", options: enumOptions("status"), required: true },
      { key: "unit_id", kind: "select", required: true, options: toOptions(units, (u) => u.name, e?.unit_id) },
      { key: "grid_ref", kind: "text", required: true, ltr: true },
    ],
    initial: (e) => ({
      type_id: e?.type_id ?? null,
      serial_number: e?.serial_number ?? "",
      status: e?.status ?? "up",
      unit_id: e?.unit_id ?? null,
      grid_ref: e?.grid_ref ?? "",
    }),
  };
}

export function useApproversConfig(canWrite: boolean): EntityConfig<Approver> {
  const { data: units } = useList<Unit>("/units");
  const { data: people } = useList<Person>("/people");
  const contacts = (keep?: string | null) =>
    toOptions(
      people?.filter((p) => p.category === "other"),
      (p) => `${p.rank} ${p.full_name}`,
      keep,
    );
  return {
    path: "/approvers",
    auditType: "approvers",
    title: he.descriptors.approvers,
    singular: he.descriptors.approver,
    canWrite,
    columns: [
      { key: "unit_id", label: he.fields.unit_id, render: (a) => a.unit_name },
      { key: "contact_id", render: (a) => `${a.contact_rank} ${a.contact_name}` },
      { key: "phone", render: (a) => <Ltr>{a.contact_phone}</Ltr> },
      { key: "red_phone", render: (a) => <Ltr>{a.contact_red_phone}</Ltr> },
    ],
    searchText: (a) => [a.unit_name, a.contact_name, a.contact_phone, a.contact_red_phone].join(" "),
    fields: (a) => [
      { key: "unit_id", kind: "select", required: true, options: toOptions(units, (u) => u.name, a?.unit_id) },
      { key: "contact_id", kind: "select", required: true, options: contacts(a?.contact_id) },
    ],
    initial: (a) => ({ unit_id: a?.unit_id ?? null, contact_id: a?.contact_id ?? null }),
  };
}
