import { Anchor, Badge, Group, Text, Tooltip } from "@mantine/core";
import { Link } from "react-router-dom";
import type {
  Approver,
  Contact,
  Equipment,
  EquipmentType,
  LuxuryItem,
  OutageType,
  Person,
  Platform,
  Site,
  SupernovaPackage,
  Unit,
} from "../../api";
import type { EntityConfig } from "../../components/entity/EntityPage";
import { OperatorAvatar } from "../../components/OperatorAvatar";
import { TimelineTab } from "../../components/entity/TimelineTab";
import { leastUsedColor, OPERATOR_COLORS } from "../../colors";
import { fmtDateTime } from "../../format";
import { he } from "../../he";
import { toOptions, useList, useSave } from "../../hooks";
import { LuxurySummary } from "./LuxurySummary";
import { PhotoSection } from "./PhotoSection";

const enumOptions = (field: string) => Object.entries(he.enums[field]).map(([value, label]) => ({ value, label }));
const nullIfEmpty = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);
const Ltr = ({ children }: { children: string | null }) => <span dir="ltr">{children ?? "—"}</span>;

export function usePeopleConfig(canWrite: boolean): EntityConfig<Person> {
  const { data: people } = useList<Person>("/people");
  const { data: units } = useList<Unit>("/units");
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
      { key: "position", render: (p) => p.position ?? "—" },
      { key: "unit_id", label: he.people.unit, render: (p) => p.unit_name ?? "—" },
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
    searchText: (p) =>
      [p.full_name, p.rank, p.position, p.unit_name, p.phone, p.personal_number, p.red_phone, p.username].join(" "),
    filters: [
      { key: "unit", label: he.people.unit, options: toOptions(units, (u) => u.name), get: (p) => p.unit_id ?? "" },
      { key: "category", label: he.fields.category, options: enumOptions("category"), get: (p) => p.category },
      { key: "service", label: he.fields.service, options: enumOptions("service"), get: (p) => p.service },
    ],
    fields: (editing) => [
      { key: "category", kind: "segmented", options: enumOptions("category"), required: true },
      { key: "full_name", kind: "text", required: true },
      { key: "rank", kind: "text", required: true },
      { key: "position", kind: "text" },
      { key: "unit_id", label: he.people.unit, kind: "select", options: toOptions(units, (u) => u.name, editing?.unit_id) },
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
      position: p?.position ?? "",
      unit_id: p?.unit_id ?? null,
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

const nameOnly = <T extends Unit | EquipmentType | OutageType | Platform>(
  path: string,
  auditType: string,
  title: string,
  singular: string,
  canWrite: boolean,
  feminine = false,
): EntityConfig<T> => ({
  path,
  auditType,
  title,
  singular,
  feminine,
  canWrite,
  columns: [{ key: "name" }],
  searchText: (r) => r.name,
  fields: () => [{ key: "name", kind: "text", required: true }],
  initial: (r) => ({ name: r?.name ?? "" }),
});

export function useContactsConfig(canWrite: boolean): EntityConfig<Contact> {
  const { data: units } = useList<Unit>("/units");
  return {
    path: "/contacts",
    auditType: "contacts",
    title: he.descriptors.contacts,
    singular: he.descriptors.contact,
    canWrite,
    columns: [
      { key: "name" },
      { key: "unit_id", label: he.people.unit, render: (c) => c.unit_name ?? "—" },
      { key: "phone", render: (c) => <Ltr>{c.phone}</Ltr> },
      { key: "red_phone", render: (c) => <Ltr>{c.red_phone}</Ltr> },
      { key: "notes", render: (c) => c.notes ?? "—" },
    ],
    searchText: (c) => [c.name, c.unit_name, c.phone, c.red_phone, c.notes].join(" "),
    filters: [{ key: "unit", label: he.people.unit, options: toOptions(units, (u) => u.name), get: (c) => c.unit_id ?? "" }],
    fields: (c) => [
      { key: "name", kind: "text", required: true },
      { key: "unit_id", label: he.people.unit, kind: "select", options: toOptions(units, (u) => u.name, c?.unit_id) },
      { key: "phone", kind: "text", ltr: true, description: he.contacts.numberHint },
      { key: "red_phone", kind: "text", ltr: true },
      { key: "notes", kind: "text" },
    ],
    initial: (c) => ({
      name: c?.name ?? "",
      unit_id: c?.unit_id ?? null,
      phone: c?.phone ?? "",
      red_phone: c?.red_phone ?? "",
      notes: c?.notes ?? "",
    }),
  };
}

export const unitsConfig = (canWrite: boolean) =>
  nameOnly<Unit>("/units", "units", he.descriptors.units, he.descriptors.unit, canWrite, true);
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

export const platformsConfig = (canWrite: boolean) =>
  nameOnly<Platform>("/platforms", "platforms", he.descriptors.platforms, he.descriptors.platform, canWrite, true);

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
      { key: "grid_ref", kind: "grid", required: true },
    ],
    initial: (s) => ({ name: s?.name ?? "", unit_id: s?.unit_id ?? null, grid_ref: s?.grid_ref ?? "" }),
    tabs: [{ value: "timeline", label: he.timeline.tab, render: (s) => <TimelineTab kind="sites" id={s.id} /> }],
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
      { key: "grid_ref", kind: "grid", required: true },
    ],
    initial: (e) => ({
      type_id: e?.type_id ?? null,
      serial_number: e?.serial_number ?? "",
      status: e?.status ?? "up",
      unit_id: e?.unit_id ?? null,
      grid_ref: e?.grid_ref ?? "",
    }),
    tabs: [{ value: "timeline", label: he.timeline.tab, render: (e) => <TimelineTab kind="equipment" id={e.id} /> }],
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

function PowerBadge({ pkg, canWrite }: { pkg: SupernovaPackage; canWrite: boolean }) {
  const save = useSave<SupernovaPackage>("/supernova-packages");
  const badge = (
    <Badge
      color={pkg.is_on ? "teal" : "gray"}
      variant={pkg.is_on ? "filled" : "light"}
      style={{ cursor: canWrite ? "pointer" : undefined }}
      onClick={(e) => {
        if (!canWrite || save.isPending) return;
        e.stopPropagation();
        save.mutate({ id: pkg.id, body: { is_on: !pkg.is_on } });
      }}
    >
      {pkg.is_on ? he.supernova.on : he.supernova.off}
    </Badge>
  );
  return canWrite ? <Tooltip label={he.supernova.togglePower}>{badge}</Tooltip> : badge;
}

/** חזל"ש with a mark when it is past or within the coming week. */
function Chazlash({ at }: { at: string | null }) {
  if (!at) return <>—</>;
  const left = new Date(at).getTime() - Date.now();
  const tone = left < 0 ? "red" : left < 7 * 864e5 ? "orange" : undefined;
  const text = (
    <Text size="sm" c={tone} fw={tone ? 600 : undefined} span dir="ltr">
      {fmtDateTime(at)}
    </Text>
  );
  return tone ? <Tooltip label={left < 0 ? he.supernova.chazlashPast : he.supernova.chazlashSoon}>{text}</Tooltip> : text;
}

export function useSupernovaConfig(canWrite: boolean): EntityConfig<SupernovaPackage> {
  const { data: units } = useList<Unit>("/units");
  const { data: platforms } = useList<Platform>("/platforms");
  const onOff = [
    { value: "on", label: he.supernova.on },
    { value: "off", label: he.supernova.off },
  ];
  const permanence = [
    { value: "permanent", label: he.supernova.permanent },
    { value: "temporary", label: he.supernova.notPermanent },
  ];
  return {
    path: "/supernova-packages",
    auditType: "supernova_packages",
    title: he.descriptors.supernova,
    singular: he.descriptors.supernovaItem,
    feminine: true,
    canWrite,
    columns: [
      { key: "package_code", render: (p) => <Ltr>{p.package_code}</Ltr> },
      { key: "serial_number", label: he.supernova.serial, render: (p) => <Ltr>{p.serial_number}</Ltr> },
      { key: "platform_id", render: (p) => p.platform_name },
      { key: "kit_number", render: (p) => <Ltr>{p.kit_number}</Ltr> },
      {
        key: "unit_id",
        label: he.supernova.unit,
        render: (p) => (p.sub_unit ? `${p.unit_name} · ${p.sub_unit}` : p.unit_name),
        text: (p) => (p.sub_unit ? `${p.unit_name} · ${p.sub_unit}` : p.unit_name),
      },
      { key: "origin_unit_id", render: (p) => p.origin_unit_name ?? "—" },
      { key: "chazlash_at", render: (p) => <Chazlash at={p.chazlash_at} /> },
      {
        key: "is_permanent",
        label: he.supernova.permanence,
        text: (p) => (p.is_permanent ? he.supernova.permanent : he.supernova.notPermanent),
        render: (p) => (
          <Badge variant="light" color={p.is_permanent ? "night" : "gray"}>
            {p.is_permanent ? he.supernova.permanent : he.supernova.notPermanent}
          </Badge>
        ),
      },
      { key: "is_on", label: he.supernova.power, text: (p) => (p.is_on ? he.supernova.on : he.supernova.off), render: (p) => <PowerBadge pkg={p} canWrite={canWrite} /> },
      { key: "grid_ref", render: (p) => <Ltr>{p.grid_ref}</Ltr> },
    ],
    searchText: (p) =>
      [p.package_code, p.serial_number, p.platform_name, p.kit_number, p.unit_name, p.sub_unit, p.origin_unit_name, p.grid_ref].join(" "),
    filters: [
      { key: "platform", label: he.fields.platform_id, options: toOptions(platforms, (t) => t.name), get: (p) => p.platform_id },
      { key: "unit", label: he.supernova.unit, options: toOptions(units, (u) => u.name), get: (p) => p.unit_id },
      { key: "power", label: he.supernova.power, options: onOff, get: (p) => (p.is_on ? "on" : "off") },
      { key: "permanence", label: he.supernova.permanence, options: permanence, get: (p) => (p.is_permanent ? "permanent" : "temporary") },
    ],
    fields: (p) => [
      { key: "package_code", kind: "text", required: true, ltr: true },
      { key: "serial_number", label: he.supernova.serial, kind: "text", required: true, ltr: true },
      { key: "platform_id", kind: "select", required: true, options: toOptions(platforms, (t) => t.name, p?.platform_id) },
      { key: "kit_number", kind: "text", ltr: true },
      { key: "unit_id", label: he.supernova.unit, kind: "select", required: true, options: toOptions(units, (u) => u.name, p?.unit_id) },
      { key: "sub_unit", kind: "text" },
      { key: "origin_unit_id", kind: "select", options: toOptions(units, (u) => u.name, p?.origin_unit_id) },
      { key: "chazlash_at", kind: "datetime" },
      { key: "permanence", label: he.supernova.permanence, kind: "segmented", options: permanence, required: true },
      { key: "power", label: he.supernova.power, kind: "segmented", options: onOff, required: true },
      { key: "grid_ref", kind: "grid", description: he.supernova.gridOptional },
    ],
    initial: (p) => ({
      package_code: p?.package_code ?? "",
      serial_number: p?.serial_number ?? "",
      platform_id: p?.platform_id ?? null,
      kit_number: p?.kit_number ?? "",
      unit_id: p?.unit_id ?? null,
      sub_unit: p?.sub_unit ?? "",
      origin_unit_id: p?.origin_unit_id ?? null,
      chazlash_at: p?.chazlash_at ?? null,
      permanence: p?.is_permanent ? "permanent" : "temporary",
      power: p?.is_on ? "on" : "off",
      grid_ref: p?.grid_ref ?? "",
    }),
    toBody: ({ permanence: perm, power, ...v }) => ({
      ...v,
      kit_number: nullIfEmpty(v.kit_number),
      sub_unit: nullIfEmpty(v.sub_unit),
      grid_ref: nullIfEmpty(v.grid_ref),
      is_permanent: perm === "permanent",
      is_on: power === "on",
    }),
  };
}

/** The linked supernova package: a link to its row in the supernova descriptor. */
function AntennaLink({ item }: { item: LuxuryItem }) {
  if (!item.supernova_package_id) return <>—</>;
  return (
    <Tooltip label={he.luxury.openAntenna}>
      <Anchor
        component={Link}
        to={`/descriptors/supernova?open=${item.supernova_package_id}`}
        onClick={(e) => e.stopPropagation()}
        dir="ltr"
        fw={500}
      >
        {item.supernova_package_code}
      </Anchor>
    </Tooltip>
  );
}

export function useLuxuryConfig(canWrite: boolean): EntityConfig<LuxuryItem> {
  const { data: units } = useList<Unit>("/units");
  const { data: platforms } = useList<Platform>("/platforms");
  const { data: packages } = useList<SupernovaPackage>("/supernova-packages");
  const { data: items } = useList<LuxuryItem>("/luxury-items");
  const unitText = (x: LuxuryItem) => (x.sub_unit ? `${x.unit_name} · ${x.sub_unit}` : x.unit_name);
  return {
    path: "/luxury-items",
    auditType: "luxury_items",
    title: he.descriptors.luxury,
    singular: he.descriptors.luxuryItem,
    canWrite,
    columns: [
      { key: "platform_id", render: (x) => x.platform_name },
      { key: "location", render: (x) => x.location ?? "—", text: (x) => x.location },
      { key: "unit_id", label: he.luxury.unit, render: unitText, text: unitText },
      { key: "supernova_package_id", label: he.luxury.antenna, render: (x) => <AntennaLink item={x} />, text: (x) => x.supernova_package_code },
    ],
    searchText: (x) => [x.platform_name, x.location, x.unit_name, x.sub_unit, x.supernova_package_code].join(" "),
    filters: [
      { key: "platform", label: he.fields.platform_id, options: toOptions(platforms, (t) => t.name), get: (x) => x.platform_id },
      { key: "unit", label: he.luxury.unit, options: toOptions(units, (u) => u.name), get: (x) => x.unit_id },
    ],
    summary: (ctx) => <LuxurySummary {...ctx} />,
    fields: (x) => {
      // a package is the antenna of one item at most: hide the ones other items use
      const taken = new Set((items ?? []).filter((i) => i.id !== x?.id).map((i) => i.supernova_package_id));
      const free = (packages ?? []).filter((p) => !taken.has(p.id));
      return [
        { key: "platform_id", kind: "select", required: true, options: toOptions(platforms, (t) => t.name, x?.platform_id) },
        { key: "location", kind: "text" },
        { key: "unit_id", label: he.luxury.unit, kind: "select", required: true, options: toOptions(units, (u) => u.name, x?.unit_id) },
        { key: "sub_unit", label: he.luxury.subUnit, kind: "text" },
        {
          key: "supernova_package_id",
          label: he.luxury.antenna,
          kind: "select",
          description: he.luxury.antennaHint,
          options: toOptions(free, (p) => `${p.package_code} · ${p.platform_name}`, x?.supernova_package_id),
        },
      ];
    },
    initial: (x) => ({
      platform_id: x?.platform_id ?? null,
      location: x?.location ?? "",
      unit_id: x?.unit_id ?? null,
      sub_unit: x?.sub_unit ?? "",
      supernova_package_id: x?.supernova_package_id ?? null,
    }),
    toBody: (v) => ({ ...v, location: nullIfEmpty(v.location), sub_unit: nullIfEmpty(v.sub_unit) }),
  };
}
