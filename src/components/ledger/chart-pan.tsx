import { useRef, type PointerEvent, type ReactNode } from "react";

export function ChartPan({
  span,
  shift,
  onShift,
  children,
}: {
  span: number;
  shift: number;
  onShift: (days: number) => void;
  children: ReactNode;
}) {
  const drag = useRef<{ x: number; y: number; start: number; active: boolean } | null>(null);

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drag.current = { x: event.clientX, y: event.clientY, start: shift, active: false };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (!current) return;
    const dx = event.clientX - current.x;
    const dy = event.clientY - current.y;
    if (!current.active) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx)) {
        drag.current = null;
        return;
      }
      current.active = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    const day = event.currentTarget.clientWidth / Math.max(span, 1);
    onShift(Math.max(0, current.start + Math.round(dx / day)));
  }

  function endDrag() {
    drag.current = null;
  }

  return (
    <div
      className="touch-pan-y"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {children}
    </div>
  );
}
