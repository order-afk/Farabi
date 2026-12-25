import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  LIBRARY_UNIT_TYPES,
  LIBRARY_UNIT_TYPE_LABELS_TR,
  type LibraryUnitDto,
  type LibraryUnitType,
} from "@farabi/shared";
import { createUnit, listUnits, updateUnit } from "../lib/inventory-client";
import { ShelvesPanel } from "./ShelvesPanel";

interface UnitsPageProps {
  canMutate: boolean;
}

export default function UnitsPage({ canMutate }: UnitsPageProps) {
  const [units, setUnits] = useState<LibraryUnitDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [unitType, setUnitType] = useState<LibraryUnitType>("main");
  const [creating, setCreating] = useState(false);

  const loadUnits = useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const response = await listUnits();
      setUnits(response.items);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Birimler yüklenemedi.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUnits();
  }, [loadUnits]);

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setErrorMessage(null);
    try {
      await createUnit({ name: name.trim(), unitType });
      setName("");
      setUnitType("main");
      await loadUnits();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Birim oluşturulamadı.",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleToggleActive = async (unit: LibraryUnitDto) => {
    setErrorMessage(null);
    try {
      await updateUnit(unit.id, { isActive: !unit.isActive });
      await loadUnits();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Birim durumu güncellenemedi.",
      );
    }
  };

  return (
    <section aria-label="Kütüphane Birimleri" className="space-y-4">
      <div
        className="pb-2.5 border-b"
        style={{ borderColor: "var(--farabi-border)" }}
      >
        <h1 className="text-xl font-bold font-editorial tracking-tight">
          Kütüphane Birimleri
        </h1>
        <p className="text-xs mt-0.5" style={{ color: "var(--farabi-text-muted)" }}>
          Fiziksel nüshaların bulunduğu kütüphane salonları, depolar ve sınıf
          kitaplıkları.
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--farabi-danger-soft)",
            borderColor: "var(--farabi-danger)",
            color: "var(--farabi-danger-text)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {canMutate && (
        <form
          onSubmit={handleCreate}
          className="farabi-sheet p-4 flex flex-wrap items-end gap-3"
        >
          <div className="flex-1 min-w-48">
            <label
              htmlFor="unit-name-input"
              className="block text-xs font-semibold mb-1"
            >
              Birim Adı *
            </label>
            <input
              id="unit-name-input"
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Örn. Depo, 10-A Sınıf Kitaplığı"
              data-testid="unit-name-input"
              className="farabi-input w-full rounded px-3 py-1.5 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="unit-type-select"
              className="block text-xs font-semibold mb-1"
            >
              Birim Türü
            </label>
            <select
              id="unit-type-select"
              value={unitType}
              onChange={(e) => setUnitType(e.target.value as LibraryUnitType)}
              data-testid="unit-type-select"
              className="farabi-input rounded px-3 py-1.5 text-sm"
            >
              {LIBRARY_UNIT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {LIBRARY_UNIT_TYPE_LABELS_TR[t]}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={creating}
            data-testid="unit-create-submit"
            className="farabi-btn-primary rounded px-4 py-1.5 text-sm font-semibold cursor-pointer"
          >
            {creating ? "Ekleniyor..." : "+ Birim Ekle"}
          </button>
        </form>
      )}

      <div className="farabi-sheet overflow-x-auto">
        <table
          data-testid="units-table"
          className="w-full text-left text-sm border-collapse"
        >
          <thead>
            <tr
              className="border-b text-xs uppercase tracking-wide"
              style={{
                backgroundColor: "var(--farabi-surface-subtle)",
                borderColor: "var(--farabi-border)",
                color: "var(--farabi-text-muted)",
              }}
            >
              <th className="px-3 py-2 font-bold">Birim Adı</th>
              <th className="px-3 py-2 font-bold">Tür</th>
              <th className="px-3 py-2 font-bold">Durum</th>
              {canMutate && (
                <th className="px-3 py-2 font-bold text-right">İşlem</th>
              )}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td
                  colSpan={canMutate ? 4 : 3}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Birimler yükleniyor...
                </td>
              </tr>
            ) : units.length === 0 ? (
              <tr>
                <td
                  colSpan={canMutate ? 4 : 3}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--farabi-text-muted)" }}
                >
                  Henüz kütüphane birimi tanımlanmamış.
                </td>
              </tr>
            ) : (
              units.map((unit) => (
                <tr
                  key={unit.id}
                  className="border-t"
                  style={{ borderColor: "var(--farabi-border)" }}
                >
                  <td className="px-3 py-2 font-semibold">{unit.name}</td>
                  <td className="px-3 py-2">
                    {LIBRARY_UNIT_TYPE_LABELS_TR[unit.unitType]}
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className="rounded px-2 py-0.5 text-xs font-bold"
                      style={
                        unit.isActive
                          ? {
                              backgroundColor: "var(--farabi-teal-soft)",
                              color: "var(--farabi-teal-text)",
                            }
                          : {
                              backgroundColor: "var(--farabi-surface-subtle)",
                              color: "var(--farabi-text-muted)",
                            }
                      }
                    >
                      {unit.isActive ? "Aktif" : "Pasif"}
                    </span>
                  </td>
                  {canMutate && (
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => handleToggleActive(unit)}
                        className="farabi-btn-secondary rounded px-2.5 py-1 text-xs font-semibold cursor-pointer"
                      >
                        {unit.isActive ? "Pasife Al" : "Aktife Al"}
                      </button>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <ShelvesPanel units={units} canMutate={canMutate} />
    </section>
  );
}
