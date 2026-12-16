import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ActionIcon, Badge, Button, Center, Group, Loader, Menu, ScrollArea, Stack, TextInput, Title, Tooltip } from "@mantine/core";
import { useQuery } from "@tanstack/react-query";
import { IconChevronDown, IconPlus, IconPresentation, IconPrinter, IconSearch } from "@tabler/icons-react";
import { api, type Order, type OrderTemplate } from "../../api";
import { fmtDateTime, fmtDay } from "../../format";
import { he } from "../../he";
import { useCan } from "../../auth";
import list from "../works/Works.module.css";
import { DailyOrderModal } from "./DailyOrderModal";
import { ExportButton } from "../../components/ExportButton";
import type { XCol } from "../../export";
import { bannerOf, dateOf } from "./shared";

export function useOrderTemplates() {
  return useQuery({ queryKey: ["order-templates"], queryFn: () => api<OrderTemplate[]>("/order-templates") });
}

const orderCols = (byId: Map<string, OrderTemplate>): XCol<Order>[] => [
  { header: he.orders.orderTitle, value: (o) => o.title, width: 36 },
  {
    header: he.orders.date,
    value: (o) => {
      const d = dateOf(byId.get(o.template_id), o);
      return d && /^\d{4}-\d\d-\d\d$/.test(d) ? fmtDay(d) : d;
    },
  },
  { header: he.orders.classification, value: (o) => bannerOf(byId.get(o.template_id), o) },
  { header: he.orders.template, value: (o) => o.template_name },
  { header: he.orders.createdBy, value: (o) => o.created_by_name },
  { header: he.orders.updated, value: (o) => fmtDateTime(o.updated_at) },
];

export function OrdersPage() {
  const can = useCan();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [daily, setDaily] = useState(false);
  const { data: orders, isLoading } = useQuery({ queryKey: ["orders"], queryFn: () => api<Order[]>("/orders") });
  const { data: templates } = useOrderTemplates();
  const byId = new Map((templates ?? []).map((t) => [t.id, t]));

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return orders ?? [];
    return (orders ?? []).filter((o) =>
      [o.title, ...Object.values(o.content)].some((v) => v.toLowerCase().includes(needle)),
    );
  }, [orders, q]);

  return (
    <Stack gap="md">
      {daily && <DailyOrderModal onClose={() => setDaily(false)} />}
      <div className={list.head}>
        <Title order={2} fz={24}>
          {he.orders.title}
        </Title>
        {orders && <span className={list.count}>{he.common.rows(rows.length)}</span>}
        <Group gap="sm" className={list.newBtn}>
          <ExportButton name={he.orders.title} cols={orderCols(byId)} rows={rows} />
          <Button variant="default" leftSection={<IconPresentation size={18} />} onClick={() => setDaily(true)}>
            {he.dailyOrder.open}
          </Button>
          {can.edit && <NewOrderButton templates={(templates ?? []).filter((t) => t.is_active)} />}
        </Group>
      </div>

      {(orders?.length ?? 0) > 0 && (
        <div className={list.filters}>
          <TextInput
            placeholder={he.orders.search}
            leftSection={<IconSearch size={16} />}
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            w={320}
            aria-label={he.orders.search}
          />
        </div>
      )}

      <div className={list.frame}>
        {isLoading ? (
          <Center p="xl">
            <Loader />
          </Center>
        ) : !rows.length ? (
          <div className={list.empty}>{orders?.length ? he.orders.noMatch : he.orders.none}</div>
        ) : (
          <ScrollArea>
            <table className={list.table} style={{ minWidth: 760 }}>
              <thead>
                <tr>
                  <th>{he.orders.orderTitle}</th>
                  <th>{he.orders.date}</th>
                  <th>{he.orders.classification}</th>
                  <th>{he.orders.createdBy}</th>
                  <th>{he.orders.updated}</th>
                  <th aria-label={he.orders.print} />
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => {
                  const t = byId.get(o.template_id);
                  const date = dateOf(t, o);
                  const banner = bannerOf(t, o);
                  return (
                    <tr
                      key={o.id}
                      className={list.row}
                      tabIndex={0}
                      onClick={() => navigate(`/orders/${o.id}`)}
                      onKeyDown={(e) => e.key === "Enter" && navigate(`/orders/${o.id}`)}
                    >
                      <td style={{ fontWeight: 600 }}>{o.title}</td>
                      <td className="tabular">{date ? fmtDay(date) : "—"}</td>
                      <td>
                        {banner ? (
                          <Badge variant="outline" color="gray" radius="sm">
                            {banner}
                          </Badge>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>{o.created_by_name ?? "—"}</td>
                      <td className="tabular">{fmtDateTime(o.updated_at)}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <Tooltip label={he.orders.print}>
                          <ActionIcon component={Link} to={`/orders/${o.id}/print`} variant="subtle" color="gray" aria-label={he.orders.print}>
                            <IconPrinter size={18} />
                          </ActionIcon>
                        </Tooltip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollArea>
        )}
      </div>
    </Stack>
  );
}

/** One active template: straight to the form; several: pick the template first. */
function NewOrderButton({ templates }: { templates: OrderTemplate[] }) {
  if (templates.length <= 1)
    return (
      <Button leftSection={<IconPlus size={18} />} component={Link} to="/orders/new">
        {he.orders.new}
      </Button>
    );
  return (
    <Menu position="bottom-end" withinPortal>
      <Menu.Target>
        <Button leftSection={<IconPlus size={18} />} rightSection={<IconChevronDown size={16} />}>
          {he.orders.new}
        </Button>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Label>{he.orders.chooseTemplate}</Menu.Label>
        {templates.map((t) => (
          <Menu.Item key={t.id} component={Link} to={`/orders/new?template=${t.id}`}>
            {t.name}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
