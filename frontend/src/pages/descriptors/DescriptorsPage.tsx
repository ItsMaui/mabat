import { Stack, Tabs } from "@mantine/core";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { EntityPage } from "../../components/entity/EntityPage";
import { he } from "../../he";
import {
  equipmentTypesConfig,
  outageTypesConfig,
  platformsConfig,
  unitsConfig,
  useApproversConfig,
  useContactsConfig,
  useEquipmentConfig,
  useLuxuryConfig,
  usePeopleConfig,
  useSitesConfig,
  useSupernovaConfig,
} from "./configs";

// MVP (spec 4.9): every authenticated user may edit descriptors.
const CAN_WRITE = true;

const KINDS = [
  { key: "people", label: he.descriptors.people },
  { key: "sites", label: he.descriptors.sites },
  { key: "equipment", label: he.descriptors.equipment },
  { key: "supernova", label: he.descriptors.supernova },
  { key: "luxury", label: he.descriptors.luxury },
  { key: "approvers", label: he.descriptors.approvers },
  { key: "contacts", label: he.descriptors.contacts },
  { key: "units", label: he.descriptors.units },
  { key: "equipment-types", label: he.descriptors.equipmentTypes },
  { key: "outage-types", label: he.descriptors.outageTypes },
  { key: "platforms", label: he.descriptors.platforms },
] as const;

const People = () => <EntityPage config={usePeopleConfig(CAN_WRITE)} />;
const Sites = () => <EntityPage config={useSitesConfig(CAN_WRITE)} />;
const Equipment = () => <EntityPage config={useEquipmentConfig(CAN_WRITE)} />;
const Approvers = () => <EntityPage config={useApproversConfig(CAN_WRITE)} />;
const Contacts = () => <EntityPage config={useContactsConfig(CAN_WRITE)} />;
const Units = () => <EntityPage config={unitsConfig(CAN_WRITE)} />;
const EquipmentTypes = () => <EntityPage config={equipmentTypesConfig(CAN_WRITE)} />;
const OutageTypes = () => <EntityPage config={outageTypesConfig(CAN_WRITE)} />;
const Supernova = () => <EntityPage config={useSupernovaConfig(CAN_WRITE)} />;
const Luxury = () => <EntityPage config={useLuxuryConfig(CAN_WRITE)} />;
const Platforms = () => <EntityPage config={platformsConfig(CAN_WRITE)} />;

const PAGES: Record<string, () => JSX.Element> = {
  people: People,
  sites: Sites,
  equipment: Equipment,
  approvers: Approvers,
  contacts: Contacts,
  units: Units,
  "equipment-types": EquipmentTypes,
  "outage-types": OutageTypes,
  supernova: Supernova,
  luxury: Luxury,
  platforms: Platforms,
};

export function DescriptorsPage() {
  const { kind } = useParams();
  const navigate = useNavigate();
  if (!kind || !PAGES[kind]) return <Navigate to="/descriptors/people" replace />;
  const Page = PAGES[kind];
  return (
    <Stack>
      <Tabs value={kind} onChange={(v) => v && navigate(`/descriptors/${v}`)}>
        <Tabs.List>
          {KINDS.map((k) => (
            <Tabs.Tab key={k.key} value={k.key}>
              {k.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      <Page key={kind} />
    </Stack>
  );
}
