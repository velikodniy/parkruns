import { createRoot } from "react-dom/client";
import { localStorageColorSchemeManager, MantineProvider } from "@mantine/core";
import "@mantine/core/styles.css";
import { App } from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { THEME_STORAGE_KEY } from "./theme.ts";

const colorSchemeManager = localStorageColorSchemeManager({
  key: THEME_STORAGE_KEY,
});

const root = createRoot(document.getElementById("root")!);
root.render(
  <MantineProvider
    defaultColorScheme="dark"
    colorSchemeManager={colorSchemeManager}
  >
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </MantineProvider>,
);
