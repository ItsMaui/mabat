import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";
import { Button, Center, Loader, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { useQuery } from "@tanstack/react-query";
import { IconArrowRight, IconPrinter } from "@tabler/icons-react";
import { api, type Order, type OrderTemplate } from "../../api";
import { he } from "../../he";
import { OrderDocument } from "./OrderDocument";
import classes from "./OrderPrint.module.css";

/** Full-page paper view, outside the app shell, so the browser prints only the order. */
export function OrderPrintPage() {
  const { id } = useParams();
  const { data: order } = useQuery({ queryKey: ["orders", id], queryFn: () => api<Order>(`/orders/${id}`) });
  const { data: template } = useQuery({
    queryKey: ["order-templates", order?.template_id],
    queryFn: () => api<OrderTemplate>(`/order-templates/${order!.template_id}`),
    enabled: Boolean(order),
  });

  useEffect(() => notifications.clean(), []);
  useEffect(() => {
    if (order) document.title = `${order.title} · מבט`;
    return () => {
      document.title = "מבט";
    };
  }, [order]);

  if (!order || !template)
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );

  return (
    <div className={classes.screen}>
      <div className={classes.toolbar}>
        <Button component={Link} to={`/orders/${order.id}`} variant="subtle" color="gray" leftSection={<IconArrowRight size={18} />}>
          {he.orders.back}
        </Button>
        <Text size="sm" c="dimmed" className={classes.hint}>
          {he.orders.printHint}
        </Text>
        <Button leftSection={<IconPrinter size={18} />} onClick={() => window.print()}>
          {he.orders.printNow}
        </Button>
      </div>
      <article className={classes.paper}>
        <OrderDocument template={template} title={order.title} content={order.content} />
      </article>
    </div>
  );
}
