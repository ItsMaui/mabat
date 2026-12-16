// Fonts are bundled (offline network, spec §0.2): Rubik for headings and numbers, Assistant for text.
import "@fontsource/assistant/400.css";
import "@fontsource/assistant/600.css";
import "@fontsource/assistant/700.css";
import "@fontsource/rubik/400.css";
import "@fontsource/rubik/500.css";
import "@fontsource/rubik/600.css";
import "@fontsource/rubik/700.css";
import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "@mantine/dates/styles.css";
import "dayjs/locale/he";
import "./global.css";

import React from "react";
import ReactDOM from "react-dom/client";
import { DirectionProvider, MantineProvider } from "@mantine/core";
import { ModalsProvider } from "@mantine/modals";
import { Notifications } from "@mantine/notifications";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ApiError } from "./api";
import { BrowserRouter } from "react-router-dom";
import { App } from "./App";
import { DayNightProvider, resolveScheme } from "./dayNight";
import { cssResolver, theme } from "./theme";

const queryClient: QueryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
  // a write refused by the handover lock: refresh the lock state so the banner shows at once
  mutationCache: new MutationCache({
    onError: (e) => {
      if (e instanceof ApiError && e.status === 423) queryClient.invalidateQueries({ queryKey: ["handovers"] });
    },
  }),
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <DirectionProvider initialDirection="rtl" detectDirection={false}>
      <MantineProvider theme={theme} cssVariablesResolver={cssResolver} defaultColorScheme={resolveScheme("auto")}>
        <DayNightProvider>
          <Notifications position="top-left" />
          <QueryClientProvider client={queryClient}>
            <ModalsProvider>
              <BrowserRouter>
                <App />
              </BrowserRouter>
            </ModalsProvider>
          </QueryClientProvider>
        </DayNightProvider>
      </MantineProvider>
    </DirectionProvider>
  </React.StrictMode>,
);
