import { Tooltip } from "@base-ui/react/tooltip";
import type * as React from "react";
import styles from "./app-tooltip.module.css";

interface AppTooltipProps {
  content: React.ReactNode;
  side?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  sideOffset?: number;
  disabled?: boolean;
  children: React.ReactElement;
}

export function AppTooltip({
  content,
  side = "bottom",
  align = "center",
  sideOffset = 6,
  disabled = false,
  children,
}: AppTooltipProps) {
  if (disabled || !content) {
    return children;
  }

  return (
    <Tooltip.Root>
      <Tooltip.Trigger render={children} />
      <Tooltip.Portal>
        <Tooltip.Positioner
          side={side}
          align={align}
          sideOffset={sideOffset}
          className={styles.positioner}
        >
          <Tooltip.Popup className={styles.popup}>{content}</Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
