import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";

/** Open dialogs, topmost last. Only the topmost one reacts to the keyboard. */
const openPanels: HTMLElement[] = [];

const FOCUSABLE =
  'a[href], button, input:not([type="hidden"]), select, textarea, [tabindex]';

function tabStops(panel: HTMLElement): HTMLElement[] {
  return [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      el.getClientRects().length > 0,
  );
}

function trapTab(event: KeyboardEvent, panel: HTMLElement): void {
  const stops = tabStops(panel);
  const first = stops[0] ?? panel;
  const last = stops.at(-1) ?? panel;
  const active = document.activeElement;
  const inside = panel.contains(active) && active !== panel;
  if (event.shiftKey ? !inside || active === first : !inside || active === last) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

type DialogName =
  | { label: string; labelledBy?: undefined }
  | { label?: undefined; labelledBy: string };

export type ModalDialogProps = DialogName & {
  onClose: () => void;
  /** While true, Escape and a click on the backdrop do not close the dialog. */
  busy?: boolean;
  closeOnBackdropClick?: boolean;
  /** Gets the focus back when the opening element is gone, e.g. an item of a closed menu. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  testId?: string;
  /** Replaces the layout of the backdrop, which centres the panel by default. */
  backdropClassName?: string;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
};

/**
 * The one wrapper for modal dialogs. Render it while the dialog is open: it takes the focus,
 * keeps Tab inside, closes on Escape and hands the focus back when it goes away.
 */
export function ModalDialog({
  label,
  labelledBy,
  onClose,
  busy = false,
  closeOnBackdropClick = false,
  returnFocusRef,
  testId,
  backdropClassName = "items-center justify-center p-4",
  className = "w-full max-w-md max-h-[90vh] overflow-y-auto rounded-md border p-5 space-y-4",
  style,
  children,
}: ModalDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Read while rendering: the commit that shows the dialog may already remove the opener.
  const [opener] = useState(() => document.activeElement);

  const requestClose = () => {
    if (!busy) {
      onClose();
    }
  };
  const latest = useRef({ requestClose, returnFocusRef });
  latest.current = { requestClose, returnFocusRef };

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) {
      return;
    }
    openPanels.push(panel);
    // The panel and not its first button: the Enter that ends a USB scan must not press anything.
    panel.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (openPanels.at(-1) !== panel) {
        return;
      }
      if (event.key === "Tab") {
        trapTab(event, panel);
      } else if (event.key === "Escape" && !event.isComposing) {
        // The page behind has its own Escape shortcuts.
        event.preventDefault();
        event.stopImmediatePropagation();
        latest.current.requestClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);

    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      openPanels.splice(openPanels.indexOf(panel), 1);
      const active = document.activeElement;
      if (active && active !== document.body && !panel.contains(active)) {
        return; // The page has already moved the focus somewhere on purpose.
      }
      for (const target of [opener, latest.current.returnFocusRef?.current]) {
        if (target instanceof HTMLElement && target !== document.body) {
          target.focus({ preventScroll: true });
          if (document.activeElement === target) {
            return;
          }
        }
      }
    };
  }, [opener]);

  // The focused button may have been disabled or replaced by the next step of the dialog.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (
      panel &&
      openPanels.at(-1) === panel &&
      document.activeElement === document.body
    ) {
      panel.focus({ preventScroll: true });
    }
  });

  return (
    <div
      className={`fixed inset-0 z-50 flex ${backdropClassName}`}
      style={{ backgroundColor: "rgba(19, 21, 26, 0.62)" }}
      onClick={
        closeOnBackdropClick
          ? (event) => {
              if (event.target === event.currentTarget) {
                requestClose();
              }
            }
          : undefined
      }
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        tabIndex={-1}
        data-testid={testId}
        className={`outline-none ${className}`}
        style={{
          backgroundColor: "var(--farabi-surface)",
          borderColor: "var(--farabi-border-control)",
          color: "var(--farabi-text)",
          ...style,
        }}
      >
        {children}
      </div>
    </div>
  );
}
