import { useState, type ReactNode, type RefObject } from "react";
import type {
  LibraryUnitDto,
  ShelfBulkBlocked,
  ShelfBulkRequest,
  ShelfBulkResponse,
  ShelfLocationDto,
} from "@farabi/shared";
import { formatApiError } from "../lib/api-client";
import { runShelfBulkAction } from "../lib/inventory-client";
import { ModalDialog } from "./ModalDialog";

interface ShelfBulkDialogProps {
  shelves: ShelfLocationDto[];
  /** Gets the focus back when the button that opened the dialog has gone. */
  returnFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  /** The shelves have changed; the message says how. The dialog may stay open. */
  onChanged: (message: string) => void;
}

const subtleButton = {
  backgroundColor: "var(--surface-page)",
  borderColor: "var(--border-default)",
  color: "var(--text-primary)",
};
const primaryButton = {
  backgroundColor: "var(--brand-bg)",
  borderColor: "var(--brand-bg)",
  color: "var(--brand-fg)",
};
const alertColors = {
  backgroundColor: "var(--alert-bg)",
  borderColor: "var(--alert-border)",
  color: "var(--alert-fg)",
};
const BUTTON =
  "rounded border px-3.5 py-1.5 text-sm font-bold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed";

function useBulkRequest() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (
    request: ShelfBulkRequest,
    onDone: (result: ShelfBulkResponse) => void,
  ) => {
    setSaving(true);
    setError(null);
    try {
      onDone(await runShelfBulkAction(request));
    } catch (err) {
      setError(formatApiError(err, "Raf işlemi tamamlanamadı."));
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, run };
}

function describeBlocked({ reason, copyCount }: ShelfBulkBlocked): string {
  switch (reason) {
    case "HAS_COPIES":
      return `rafta ${copyCount} nüsha var`;
    case "HAS_ARCHIVED_COPIES":
      return "arşivlenmiş nüshalar bu rafa kayıtlı";
    case "CODE_TAKEN":
      return "hedef birimde aynı kodda bir raf var";
  }
}

function BlockedList({ title, blocked }: { title: string; blocked: ShelfBulkBlocked[] }) {
  return (
    <div className="space-y-1 text-sm">
      <p className="font-semibold">{title}</p>
      <ul
        data-testid="shelf-blocked-list"
        // Scrolls with many shelves, so the keyboard has to reach it.
        tabIndex={0}
        aria-label={title}
        className="max-h-48 overflow-y-auto rounded border px-3 py-2 space-y-1"
        style={{ borderColor: "var(--border-default)" }}
      >
        {blocked.map((shelf) => (
          <li key={shelf.id}>
            <span className="font-mono font-bold">{shelf.code}</span>:{" "}
            {describeBlocked(shelf)}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ErrorBox({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded border p-2.5 text-sm" style={alertColors}>
      {message}
    </div>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap justify-end gap-2">{children}</div>;
}

export function DeleteShelvesDialog({
  shelves,
  returnFocusRef,
  onClose,
  onChanged,
}: ShelfBulkDialogProps) {
  // The list behind the dialog changes while the result is shown.
  const [selected] = useState(shelves);
  const [result, setResult] = useState<ShelfBulkResponse | null>(null);
  const { saving, error, run } = useBulkRequest();

  const withBooks: ShelfBulkBlocked[] = selected
    .filter((shelf) => shelf.copyCount > 0)
    .map(({ id, code, copyCount }) => ({ id, code, copyCount, reason: "HAS_COPIES" }));
  const activeIds = new Set(selected.filter((s) => s.isActive).map((s) => s.id));
  const toDeactivate = (result?.blocked ?? [])
    .map((shelf) => shelf.id)
    .filter((id) => activeIds.has(id));

  const handleDelete = () =>
    run({ action: "delete", ids: selected.map((shelf) => shelf.id) }, (done) => {
      onChanged(
        done.blocked.length === 0
          ? `${selected.length} raf silindi.`
          : `${done.deletedIds.length} raf silindi, ${done.blocked.length} raf silinemedi.`,
      );
      if (done.blocked.length === 0) onClose();
      else setResult(done);
    });

  const handleDeactivate = () =>
    run({ action: "deactivate", ids: toDeactivate }, (done) => {
      onChanged(`${done.updatedIds.length} raf pasife alındı.`);
      onClose();
    });

  return (
    <ModalDialog
      labelledBy="shelf-delete-title"
      onClose={onClose}
      busy={saving}
      returnFocusRef={returnFocusRef}
      testId="shelf-delete-dialog"
    >
      <h2 id="shelf-delete-title" className="text-base font-bold">
        Rafları Sil
      </h2>

      {result ? (
        <>
          <p role="status" className="text-sm">
            {result.deletedIds.length > 0
              ? `${result.deletedIds.length} raf silindi.`
              : "Hiçbir raf silinmedi."}
          </p>
          <BlockedList title="Silinemeyen raflar" blocked={result.blocked} />
          <p className="text-sm">
            {toDeactivate.length > 0
              ? "Bu rafları pasife alabilirsiniz: nüshalar rafta kalır, ancak rafa yeni nüsha atanamaz ve raf kioskta görünmez."
              : "Bu raflar zaten pasif."}
          </p>
        </>
      ) : (
        <>
          <p className="text-sm">
            Seçili {selected.length} raf kalıcı olarak silinecek. Üzerinde nüsha
            bulunan raflar silinmez.
          </p>
          {withBooks.length > 0 && (
            <BlockedList title="Dolu olduğu için silinmeyecek" blocked={withBooks} />
          )}
        </>
      )}

      {error && <ErrorBox message={error} />}

      <Actions>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className={BUTTON}
          style={subtleButton}
        >
          {result ? "Kapat" : "Vazgeç"}
        </button>
        {result ? (
          toDeactivate.length > 0 && (
            <button
              type="button"
              onClick={() => void handleDeactivate()}
              disabled={saving}
              data-testid="shelf-blocked-deactivate"
              className={BUTTON}
              style={primaryButton}
            >
              {saving ? "Pasife alınıyor..." : `${toDeactivate.length} Rafı Pasife Al`}
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={() => void handleDelete()}
            disabled={saving}
            data-testid="shelf-delete-confirm"
            className={BUTTON}
            style={alertColors}
          >
            {saving ? "Siliniyor..." : "Sil"}
          </button>
        )}
      </Actions>
    </ModalDialog>
  );
}

export function EditShelvesDialog({
  shelves,
  units,
  returnFocusRef,
  onClose,
  onChanged,
}: ShelfBulkDialogProps & { units: LibraryUnitDto[] }) {
  const [selected] = useState(shelves);
  const [unitId, setUnitId] = useState("");
  const [changesLabel, setChangesLabel] = useState(false);
  const [label, setLabel] = useState("");
  const [blocked, setBlocked] = useState<ShelfBulkBlocked[]>([]);
  const { saving, error, run } = useBulkRequest();
  const finished = blocked.length > 0;

  const handleSave = () =>
    run(
      {
        action: "update",
        ids: selected.map((shelf) => shelf.id),
        changes: {
          ...(unitId ? { libraryUnitId: unitId } : {}),
          ...(changesLabel ? { label } : {}),
        },
      },
      (done) => {
        onChanged(
          `${done.updatedIds.length} raf güncellendi` +
            (done.movedCopyCount > 0
              ? `, ${done.movedCopyCount} nüsha yeni birime geçti.`
              : "."),
        );
        if (done.blocked.length === 0) onClose();
        else setBlocked(done.blocked);
      },
    );

  return (
    <ModalDialog
      labelledBy="shelf-edit-title"
      onClose={onClose}
      busy={saving}
      returnFocusRef={returnFocusRef}
      testId="shelf-edit-dialog"
    >
      <h2 id="shelf-edit-title" className="text-base font-bold">
        Rafları Toplu Düzenle
      </h2>

      {finished ? (
        <BlockedList title="Değiştirilmeyen raflar" blocked={blocked} />
      ) : (
        <>
          <p className="text-sm">
            Değişiklik seçili {selected.length} rafın tümüne uygulanır.
          </p>
          <div className="space-y-1">
            <label htmlFor="shelf-edit-unit" className="block text-sm font-semibold">
              Birim
            </label>
            <select
              id="shelf-edit-unit"
              aria-describedby="shelf-edit-unit-hint"
              value={unitId}
              disabled={saving}
              onChange={(event) => setUnitId(event.target.value)}
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={subtleButton}
            >
              <option value="">Değiştirme</option>
              {units.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.name}
                </option>
              ))}
            </select>
            <p
              id="shelf-edit-unit-hint"
              className="text-xs"
              style={{ color: "var(--farabi-text-muted)" }}
            >
              Raflardaki nüshalar da yeni birime geçer.
            </p>
          </div>
          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={changesLabel}
                disabled={saving}
                onChange={(event) => setChangesLabel(event.target.checked)}
              />
              Etiketi değiştir
            </label>
            {changesLabel && (
              <input
                type="text"
                aria-label="Yeni etiket"
                value={label}
                maxLength={120}
                disabled={saving}
                onChange={(event) => setLabel(event.target.value)}
                placeholder="Boş bırakılırsa etiket silinir"
                className="w-full rounded border px-3 py-1.5 text-sm"
                style={subtleButton}
              />
            )}
          </div>
        </>
      )}

      {error && <ErrorBox message={error} />}

      <Actions>
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className={BUTTON}
          style={subtleButton}
        >
          {finished ? "Kapat" : "Vazgeç"}
        </button>
        {!finished && (
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving || (!unitId && !changesLabel)}
            data-testid="shelf-edit-save"
            className={BUTTON}
            style={primaryButton}
          >
            {saving ? "Kaydediliyor..." : "Kaydet"}
          </button>
        )}
      </Actions>
    </ModalDialog>
  );
}
