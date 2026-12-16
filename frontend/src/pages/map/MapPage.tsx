import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ActionIcon,
  Alert,
  Button,
  Checkbox,
  Group,
  Modal,
  NumberInput,
  Stack,
  Text,
  TextInput,
  Title,
  Tooltip,
} from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { IconFocus2, IconInfoCircle, IconSearch, IconSettings } from "@tabler/icons-react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api, type Equipment, type MapSettings, type Site, type SupernovaPackage } from "../../api";
import { useCan } from "../../auth";
import { parseGrid } from "../../components/entity/FormFields";
import { describeError } from "../../errors";
import { fmtDateTime } from "../../format";
import { he } from "../../he";
import { useList } from "../../hooks";
import { fmtItm, itmToLatLng, latLngToItm } from "./itm";
import classes from "./MapPage.module.css";
import region from "./region.json";

type Kind = "sites" | "equipment" | "supernova";
interface Point {
  kind: Kind;
  id: string;
  label: string;
  grid: string;
  latlng: [number, number];
  state: "up" | "down" | "on" | "off" | null;
  details: [string, string][];
  path: string;
}

const NORTH: L.LatLngBoundsExpression = [
  [32.55, 34.85],
  [33.4, 35.95],
];

function useMapSettings() {
  return useQuery({ queryKey: ["map-settings"], queryFn: () => api<MapSettings>("/map-settings") });
}

/** Points with a valid נ.צ; the rest are counted as missing. */
function usePoints() {
  const { data: sites } = useList<Site>("/sites");
  const { data: equipment } = useList<Equipment>("/equipment");
  const { data: packages } = useList<SupernovaPackage>("/supernova-packages");
  return useMemo(() => {
    const points: Point[] = [];
    const missing: Record<Kind, number> = { sites: 0, equipment: 0, supernova: 0 };
    const add = (p: Omit<Point, "latlng">) => {
      const g = parseGrid(p.grid);
      if (!g) missing[p.kind]++;
      else points.push({ ...p, latlng: itmToLatLng(g[0], g[1]) });
    };
    for (const s of sites ?? [])
      if (s.is_active)
        add({ kind: "sites", id: s.id, label: s.name, grid: s.grid_ref, state: null, path: "/descriptors/sites",
              details: [[he.map.unit, s.unit_name]] });
    for (const e of equipment ?? [])
      if (e.is_active)
        add({ kind: "equipment", id: e.id, label: `${e.type_name} ${e.serial_number}`, grid: e.grid_ref, state: e.status,
              path: "/descriptors/equipment",
              details: [[he.fields.status, he.enums.status[e.status]], [he.map.unit, e.unit_name]] });
    for (const p of packages ?? [])
      if (p.is_active)
        add({ kind: "supernova", id: p.id, label: p.package_code, grid: p.grid_ref ?? "", state: p.is_on ? "on" : "off",
              path: "/descriptors/supernova",
              details: [
                [he.supernova.power, p.is_on ? he.supernova.on : he.supernova.off],
                [he.fields.platform_id, p.platform_name],
                [he.supernova.unit, p.sub_unit ? `${p.unit_name} · ${p.sub_unit}` : p.unit_name],
                [he.fields.chazlash_at, p.chazlash_at ? fmtDateTime(p.chazlash_at) : "—"],
              ] });
    return { points, missing, loaded: Boolean(sites && equipment && packages) };
  }, [sites, equipment, packages]);
}

function iconFor(p: Point, selected: boolean) {
  const shape = { sites: classes.site, equipment: classes.equip, supernova: classes.pkg }[p.kind];
  const el = document.createElement("span");
  el.className = `${classes.mk} ${shape}${selected ? ` ${classes.mkSel}` : ""}`;
  if (p.state === "down") el.dataset.down = "";
  if (p.state === "off") el.dataset.off = "";
  return L.divIcon({ html: el, className: "", iconSize: [14, 14], iconAnchor: [7, 7] });
}

const textEl = (t: string) => {
  const el = document.createElement("span");
  el.textContent = t;
  return el;
};

/** ITM grid lines (every 1 / 5 / 10 / 20 km by zoom), labelled in km at the map's bottom and side. */
function drawGrid(map: L.Map, layer: L.LayerGroup) {
  layer.clearLayers();
  const b = map.getBounds();
  const z = map.getZoom();
  const step = z >= 13 ? 1000 : z >= 11 ? 5000 : z >= 9 ? 10000 : 20000;
  const corners = [b.getSouthWest(), b.getNorthEast(), b.getNorthWest(), b.getSouthEast()].map((c) => latLngToItm(c.lat, c.lng));
  const [e0, e1] = [Math.min(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[0]))];
  const [n0, n1] = [Math.min(...corners.map((c) => c[1])), Math.max(...corners.map((c) => c[1]))];
  if ((e1 - e0) / step > 80 || (n1 - n0) / step > 80) return;
  const style = { color: "#7a83a8", weight: 1, opacity: 0.35, interactive: false };
  const label = (latlng: L.LatLngExpression, t: string, anchor: [number, number]) =>
    L.marker(latlng, {
      interactive: false,
      icon: L.divIcon({ html: textEl(t), className: classes.gridLabel, iconSize: [40, 12], iconAnchor: anchor }),
    }).addTo(layer);
  // labels: eastings along the bottom edge, northings along the west edge (the panel covers the east)
  const south = b.getSouth();
  const west = b.getWest();
  const nSouth = latLngToItm(south, b.getCenter().lng)[1];
  const eWest = latLngToItm(b.getCenter().lat, west)[0];
  for (let e = Math.ceil(e0 / step) * step; e <= e1; e += step) {
    const pts: L.LatLngExpression[] = [];
    for (let n = Math.floor(n0 / step) * step; n <= n1 + step; n += step / 2) pts.push(itmToLatLng(e, n));
    L.polyline(pts, style).addTo(layer);
    label([south, itmToLatLng(e, nSouth)[1]], String(e / 1000), [-3, 14]);
  }
  for (let n = Math.ceil(n0 / step) * step; n <= n1; n += step) {
    const pts: L.LatLngExpression[] = [];
    for (let e = Math.floor(e0 / step) * step; e <= e1 + step; e += step / 2) pts.push(itmToLatLng(e, n));
    L.polyline(pts, style).addTo(layer);
    label([itmToLatLng(eWest, n)[0], west], String(n / 1000), [-4, 13]);
  }
}

/** `wall`: the wall display's map (no title or tools, fills its box). */
export function MapPage({ wall = false }: { wall?: boolean }) {
  const can = useCan();
  const { data: settings } = useMapSettings();
  const { points, missing, loaded } = usePoints();
  const [show, setShow] = useState<Record<Kind, boolean>>({ sites: true, equipment: true, supernova: true });
  const [selected, setSelected] = useState<Point | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState(false);

  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const markers = useRef<L.LayerGroup | null>(null);
  const fitted = useRef(false);

  // the map itself: created once
  useEffect(() => {
    const m = L.map(box.current!, { zoomControl: false, attributionControl: false, minZoom: 6 }).fitBounds(NORTH);
    L.control.zoom({ position: "topleft" }).addTo(m);
    L.control.scale({ position: "bottomleft", imperial: false }).addTo(m);
    const grid = L.layerGroup().addTo(m);
    const redraw = () => drawGrid(m, grid);
    m.on("moveend zoomend", redraw);
    m.on("mousemove", (e: L.LeafletMouseEvent) => setCursor(fmtItm(...latLngToItm(e.latlng.lat, e.latlng.lng))));
    m.on("mouseout", () => setCursor(null));
    markers.current = L.layerGroup().addTo(m);
    map.current = m;
    redraw();
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  // background: the network's tile server, else the bundled coastline and lakes
  useEffect(() => {
    const m = map.current;
    if (!m || !settings) return;
    let bg: L.Layer;
    if (settings.tile_url) {
      bg = L.tileLayer(settings.tile_url, { maxZoom: settings.max_zoom }).addTo(m);
      m.setMaxZoom(settings.max_zoom);
    } else {
      const line = { color: "#5a7fb0", weight: 1.6, opacity: 0.9, interactive: false };
      bg = L.layerGroup([
        ...region.coast.map((c) => L.polyline(c.map(([x, y]) => [y, x] as [number, number]), line)),
        ...region.lakes.map((c) =>
          L.polygon(c.map(([x, y]) => [y, x] as [number, number]), { ...line, fillColor: "#7fa6d6", fillOpacity: 0.35 }),
        ),
      ]).addTo(m);
      m.setMaxZoom(16);
    }
    if ("bringToBack" in bg) (bg as L.TileLayer).bringToBack();
    return () => {
      bg.remove();
    };
  }, [settings]);

  const visible = points.filter((p) => show[p.kind]);

  useEffect(() => {
    const layer = markers.current;
    if (!layer) return;
    layer.clearLayers();
    for (const p of visible) {
      L.marker(p.latlng, { icon: iconFor(p, selected?.id === p.id), keyboard: true, title: p.label })
        .bindTooltip(textEl(p.label), { direction: "top", offset: [0, -8] })
        .on("click", () => setSelected(p))
        .addTo(layer);
    }
  }, [visible, selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const fitAll = () => {
    if (map.current && points.length) map.current.fitBounds(L.latLngBounds(points.map((p) => p.latlng)).pad(0.15));
  };
  useEffect(() => {
    if (loaded && !fitted.current && points.length) {
      fitted.current = true;
      fitAll();
    }
  }, [loaded, points.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const matches = q.trim()
    ? points.filter((p) => `${p.label} ${p.grid}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 6)
    : [];
  const go = (p: Point) => {
    setShow((s) => ({ ...s, [p.kind]: true }));
    setSelected(p);
    setQ("");
    map.current?.setView(p.latlng, Math.max(map.current.getZoom(), 13));
  };

  const count = (k: Kind) => points.filter((p) => p.kind === k).length;
  const totalMissing = missing.sites + missing.equipment + missing.supernova;
  const LAYERS: { kind: Kind; label: string; legend: [string, string, Record<string, string>][] }[] = [
    { kind: "sites", label: he.map.sites, legend: [] },
    {
      kind: "equipment",
      label: he.map.equipment,
      legend: [
        [he.map.up, classes.equip, {}],
        [he.map.down, classes.equip, { "data-down": "" }],
      ],
    },
    {
      kind: "supernova",
      label: he.map.supernova,
      legend: [
        [he.map.on, classes.pkg, {}],
        [he.map.off, classes.pkg, { "data-off": "" }],
      ],
    },
  ];
  const swatch = (kind: Kind) => ({ sites: classes.site, equipment: classes.equip, supernova: classes.pkg })[kind];

  return (
    <Stack gap="md" h={wall ? "100%" : undefined}>
      {editing && settings && <SettingsModal settings={settings} onClose={() => setEditing(false)} />}
      {!wall && <Group justify="space-between">
        <Title order={2} fz={24}>
          {he.map.title}
        </Title>
        <Group gap="xs">
          <Tooltip label={he.map.fit}>
            <ActionIcon variant="default" size={36} onClick={fitAll} aria-label={he.map.fit}>
              <IconFocus2 size={18} />
            </ActionIcon>
          </Tooltip>
          {can.admin && (
            <Button variant="default" leftSection={<IconSettings size={16} />} onClick={() => setEditing(true)}>
              {he.map.settings}
            </Button>
          )}
        </Group>
      </Group>}

      <div className={classes.wrap} data-wall={wall || undefined}>
        <div ref={box} className={classes.map} />

        <aside className={classes.panel} aria-label={he.map.layers}>
          <div style={{ position: "relative" }}>
            <TextInput
              size="xs"
              placeholder={he.map.search}
              leftSection={<IconSearch size={14} />}
              value={q}
              onChange={(e) => setQ(e.currentTarget.value)}
              onKeyDown={(e) => e.key === "Enter" && matches[0] && go(matches[0])}
              aria-label={he.map.search}
            />
            {q.trim() && (
              <Stack gap={0} mt={4}>
                {matches.length ? (
                  matches.map((p) => (
                    <Button key={p.id} variant="subtle" size="compact-sm" justify="flex-start" onClick={() => go(p)}>
                      {p.label}
                    </Button>
                  ))
                ) : (
                  <Text size="xs" c="dimmed" px={8}>
                    {he.map.noResults}
                  </Text>
                )}
              </Stack>
            )}
          </div>

          <Stack gap={8}>
            {LAYERS.map((l) => (
              <div key={l.kind}>
                <label className={classes.layer}>
                  <Checkbox
                    size="xs"
                    checked={show[l.kind]}
                    onChange={(e) => {
                      // read now: React clears the event's currentTarget before a state updater runs
                      const on = e.currentTarget.checked;
                      setShow((s) => ({ ...s, [l.kind]: on }));
                    }}
                  />
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                    <span className={`${classes.mk} ${swatch(l.kind)}`} />
                    {l.label}
                  </span>
                  <span className={classes.layerCount}>{count(l.kind)}</span>
                </label>
                {l.legend.length > 0 && (
                  <div className={classes.legend}>
                    {l.legend.map(([t, cls, data]) => (
                      <span key={t}>
                        <span className={`${classes.mk} ${cls}`} style={{ width: 10, height: 10 }} {...data} />
                        {t}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </Stack>

          {totalMissing > 0 && <div className={classes.note}>{he.map.missing(totalMissing)}</div>}
          {settings && !settings.tile_url && (
            <Alert variant="light" color="gray" p={8} icon={<IconInfoCircle size={16} />}>
              <Text size="xs">
                {he.map.noTiles} {can.admin && he.map.noTilesAdmin}
              </Text>
            </Alert>
          )}

          {selected && (
            <div className={classes.selected}>
              <Text fw={600}>{selected.label}</Text>
              <dl>
                <dt>{he.fields.grid_ref}</dt>
                <dd dir="ltr" style={{ textAlign: "end" }}>
                  {selected.grid}
                </dd>
                {selected.details.map(([k, v]) => (
                  <div key={k} style={{ display: "contents" }}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                  </div>
                ))}
              </dl>
              <Button component={Link} to={`${selected.path}?open=${selected.id}`} size="xs" variant="light">
                {he.map.open}
              </Button>
            </div>
          )}
        </aside>

        {cursor && (
          <div className={classes.readout}>
            {he.map.cursor} <b>{cursor}</b>
          </div>
        )}
      </div>
    </Stack>
  );
}

function SettingsModal({ settings, onClose }: { settings: MapSettings; onClose: () => void }) {
  const qc = useQueryClient();
  const [url, setUrl] = useState(settings.tile_url ?? "");
  const [maxZoom, setMaxZoom] = useState<number>(settings.max_zoom);
  const [error, setError] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () =>
      api<MapSettings>("/map-settings", { method: "PUT", body: JSON.stringify({ tile_url: url.trim() || null, max_zoom: maxZoom }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["map-settings"] });
      notifications.show({ color: "teal", message: he.map.saved });
      onClose();
    },
    onError: (e) => {
      const { field, message } = describeError(e);
      if (field === "tile_url") setError(message);
      else notifications.show({ color: "red", message });
    },
  });
  return (
    <Modal opened onClose={onClose} title={he.map.settings} centered>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Stack gap="md">
          <TextInput
            label={he.map.tileUrl}
            description={he.map.tileUrlHint}
            placeholder="http://maps.local/tiles/{z}/{x}/{y}.png"
            value={url}
            onChange={(e) => {
              setUrl(e.currentTarget.value);
              setError(null);
            }}
            error={error}
            dir="ltr"
          />
          <NumberInput label={he.map.maxZoom} value={maxZoom} onChange={(v) => setMaxZoom(Number(v) || 18)} min={1} max={22} w={140} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {he.common.cancel}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {he.common.save}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
