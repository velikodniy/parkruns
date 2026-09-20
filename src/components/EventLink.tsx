import { Anchor } from "@mantine/core";
import type { ReactNode } from "react";

interface EventLinkProps {
  url?: string | null;
  children: ReactNode;
}

export function EventLink({ url, children }: EventLinkProps) {
  if (!url) return <>{children}</>;
  return (
    <Anchor
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      c="inherit"
      underline="hover"
    >
      {children}
    </Anchor>
  );
}
