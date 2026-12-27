import { themeBootScript } from "@foundry/ui/admin/theme";
import { InlineScript } from "@foundry/ui/inline-script";
import { Toaster } from "@foundry/ui/admin/toast";
import { NavigationProgress } from "@foundry/navigation/progress";
import { createRootRoute, HeadContent, Outlet, Scripts, useRouterState } from "@tanstack/react-router";
import { ICONS, PREVIEW } from "../shared/preview";
import { THEME_KEY } from "../shared/theme";
import styles from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "Caravan" }, ...PREVIEW],
    links: [...ICONS, { rel: "stylesheet", href: styles }],
  }),
  component: Root,
});

function Root() {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <InlineScript html={themeBootScript(THEME_KEY)} />
        <HeadContent />
      </head>
      <body className="admin-ui">
        <NavigationProgress useRouterState={useRouterState} />
        <Outlet />
        <Toaster />
        <Scripts />
      </body>
    </html>
  );
}
