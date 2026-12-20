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
      <div>
        <h1 className="text-lg font-bold">Kütüphane Birimleri</h1>
        <p className="text-xs" style={{ color: "var(--text-secondary)" }}>
          Fiziksel nüshaların bulunduğu kütüphane salonları, depolar ve sınıf
          kitaplıkları.
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded border p-3 text-sm"
          style={{
            backgroundColor: "var(--alert-bg)",
            borderColor: "var(--alert-border)",
            color: "var(--alert-fg)",
          }}
        >
          {errorMessage}
        </div>
      )}

      {canMutate && (
        <form
          onSubmit={handleCreate}
          className="rounded border p-4 flex flex-wrap items-end gap-3"
          style={{
            backgroundColor: "var(--surface-subtle)",
            borderColor: "var(--border-default)",
          }}
        >
          <div className="flex-1 min-w-48">
            <label className="block text-xs font-semibold mb-1">
              Birim Adı *
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Örn. Depo, 10-A Sınıf Kitaplığı"
              data-testid="unit-name-input"
              className="w-full rounded border px-3 py-1.5 text-sm"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1">
              Birim Türü
            </label>
            <select
              value={unitType}
              onChange={(e) => setUnitType(e.target.value as LibraryUnitType)}
              data-testid="unit-type-select"
              className="rounded border px-3 py-1.5 text-sm"
              style={{
                backgroundColor: "var(--surface-card)",
                borderColor: "var(--border-default)",
                color: "var(--text-primary)",
              }}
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
            className="rounded px-4 py-1.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
            style={{
              backgroundColor: "var(--brand-bg)",
              color: "var(--brand-fg)",
            }}
          >
            {creating ? "Ekleniyor..." : "+ Birim Ekle"}
          </button>
        </form>
      )}

      <div
        className="overflow-x-auto rounded border"
        style={{ borderColor: "var(--border-default)" }}
      >
        <table
          data-testid="units-table"
          className="w-full text-left text-sm border-collapse"
        >
          <thead>
            <tr
              className="border-b text-xs uppercase"
              style={{
                backgroundColor: "var(--surface-subtle)",
                borderColor: "var(--border-default)",
                color: "var(--text-secondary)",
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
                  style={{ color: "var(--text-secondary)" }}
                >
                  Birimler yükleniyor...
                </td>
              </tr>
            ) : units.length === 0 ? (
              <tr>
                <td
                  colSpan={canMutate ? 4 : 3}
                  className="px-3 py-5 text-center text-sm"
                  style={{ color: "var(--text-secondary)" }}
                >
                  Henüz kütüphane birimi tanımlanmamış.
                </td>
              </tr>
            ) : (
              units.map((unit) => (
                <tr
                  key={unit.id}
                  className="border-t"
                  style={{ borderColor: "var(--border-default)" }}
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
                        className="rounded border px-2.5 py-1 text-xs font-semibold cursor-pointer"
                        style={{
                          backgroundColor: "var(--farabi-surface)",
                          borderColor: "var(--farabi-border)",
                          color: "var(--farabi-text)",
                        }}
                      >
                        {unit.isActive ? "Pasife Al" : "Aktifleştir"}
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
