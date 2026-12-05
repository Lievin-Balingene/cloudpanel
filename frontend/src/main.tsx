import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { DataSaverProvider } from "./components/DataSaverProvider";
import { I18nProvider } from "./i18n/I18nProvider";
import "./index.css";
import { useThemeStore } from "./stores/theme";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

useThemeStore.getState().hydrate();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <DataSaverProvider>
          <BrowserRouter>
            <App />
          </BrowserRouter>
        </DataSaverProvider>
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
);
