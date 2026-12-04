import type * as React from "react";
import { useEffect, useRef, useState } from "react";

interface DragState {
  startX: number;
  startY: number;
  startOffsetX: number;
  startOffsetY: number;
  minDx: number;
  maxDx: number;
  minDy: number;
  maxDy: number;
}

const INTERACTIVE_SELECTOR =
  "button, a, input, textarea, select, [role='button'], [data-no-drag]";

export function useDraggableDialog(open: boolean) {
  const popupRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);

  // Reset position when reopening (leaving the close animation at its current spot).
  useEffect(() => {
    if (open) {
      setOffset({ x: 0, y: 0 });
      setIsDragging(false);
      dragRef.current = null;
    }
  }, [open]);

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_SELECTOR)) return;

    const popup = popupRef.current;
    if (!popup) return;

    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);

    const rect = popup.getBoundingClientRect();
    const minDx = 64 - rect.right;
    const maxDx = window.innerWidth - 64 - rect.left;
    const minDy = 8 - rect.top;
    const maxDy = window.innerHeight - 48 - rect.top;

    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: offset.x,
      startOffsetY: offset.y,
      minDx,
      maxDx,
      minDy,
      maxDy,
    };
    setIsDragging(true);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = Math.min(drag.maxDx, Math.max(drag.minDx, e.clientX - drag.startX));
    const dy = Math.min(drag.maxDy, Math.max(drag.minDy, e.clientY - drag.startY));
    setOffset({
      x: Math.round(drag.startOffsetX + dx),
      y: Math.round(drag.startOffsetY + dy),
    });
  };

  const endDrag = (e: React.PointerEvent<HTMLElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest(INTERACTIVE_SELECTOR)) return;
    setOffset({ x: 0, y: 0 });
  };

  const popupStyle: React.CSSProperties =
    offset.x !== 0 || offset.y !== 0
      ? { translate: `${offset.x}px ${offset.y}px` }
      : {};

  const handleStyle: React.CSSProperties = {
    cursor: isDragging ? "grabbing" : "grab",
    userSelect: "none",
    touchAction: "none",
  };

  return {
    popupProps: {
      ref: popupRef,
      style: popupStyle,
    },
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onDoubleClick,
      style: handleStyle,
    },
  };
}
