import { MATERIAL_TYPE_LABELS_TR, type MaterialType } from "@farabi/shared";
import { getDeweyBadgeInfo } from "../lib/dewey-badge";

export type BookCoverSize = "sm" | "md" | "lg";

interface BookCoverProps {
  title: string;
  author?: string | null;
  deweyCode?: string | null;
  materialType?: MaterialType;
  coverDataUrl?: string | null;
  size?: BookCoverSize;
  className?: string;
}

const SIZE_STYLES: Record<
  BookCoverSize,
  {
    box: string;
    padding: string;
    title: string;
    author: string;
    stamp: string;
    typeLabel: string;
    showAuthor: boolean;
    showType: boolean;
  }
> = {
  sm: {
    box: "w-14 h-[84px]",
    padding: "pl-3 pr-1.5 py-1.5",
    title: "text-[9px] leading-[1.18] line-clamp-3",
    author: "",
    stamp: "text-[8px]",
    typeLabel: "",
    showAuthor: false,
    showType: false,
  },
  md: {
    box: "w-20 h-[120px]",
    padding: "pl-3.5 pr-2 py-2",
    title: "text-[11px] leading-[1.2] line-clamp-3",
    author: "text-[9px] leading-tight truncate",
    stamp: "text-[9px]",
    typeLabel: "",
    showAuthor: true,
    showType: false,
  },
  lg: {
    box: "w-32 h-[192px]",
    padding: "pl-4 pr-3 py-3",
    title: "text-[15px] leading-[1.22] line-clamp-4",
    author: "text-[11px] leading-snug line-clamp-2",
    stamp: "text-[11px]",
    typeLabel: "text-[9px] tracking-wider uppercase",
    showAuthor: true,
    showType: true,
  },
};

function getPaletteClass(deweyClassName: string): string {
  const prefix = "dewey-badge dewey-badge-";
  if (deweyClassName.startsWith(prefix)) {
    const suffix = deweyClassName.slice(prefix.length);
    if (suffix === "default") {
      return "farabi-cover-palette-default";
    }
    if (suffix.length === 1 && suffix >= "0" && suffix <= "9") {
      return `farabi-cover-palette-${suffix}`;
    }
  }
  return "farabi-cover-palette-default";
}

function hashTitleVariant(title: string, author?: string | null): number {
  const input = `${title}\u0000${author ?? ""}`;
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 3;
}

function CoverOrnament({ variant }: { variant: number }) {
  if (variant === 0) {
    return (
      <svg
        width="16"
        height="8"
        viewBox="0 0 16 8"
        fill="none"
        aria-hidden="true"
        className="opacity-45 shrink-0"
      >
        <path
          d="M1 4h14M8 1l3 3-3 3-3-3 3-3z"
          stroke="currentColor"
          strokeWidth="1"
        />
      </svg>
    );
  }
  if (variant === 1) {
    return (
      <svg
        width="16"
        height="8"
        viewBox="0 0 16 8"
        fill="none"
        aria-hidden="true"
        className="opacity-45 shrink-0"
      >
        <path
          d="M2 2h12M4 6h8"
          stroke="currentColor"
          strokeWidth="1"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg
      width="16"
      height="8"
      viewBox="0 0 16 8"
      fill="none"
      aria-hidden="true"
      className="opacity-45 shrink-0"
    >
      <circle cx="4" cy="4" r="1.2" fill="currentColor" />
      <circle cx="8" cy="4" r="1.6" fill="currentColor" />
      <circle cx="12" cy="4" r="1.2" fill="currentColor" />
    </svg>
  );
}

/**
 * Zero-network 2:3 editorial cloth-bound typographic book cover.
 * Renders an uploaded tenant-scoped cover image when provided, otherwise falls back to Dewey typography
 * with deterministic per-title visual variety so books in the same Dewey band remain distinct.
 * Decorative companion to visible heading text (aria-hidden="true").
 */
export function BookCover({
  title,
  author,
  deweyCode,
  materialType,
  coverDataUrl,
  size = "md",
  className = "",
}: BookCoverProps) {
  const dewey = getDeweyBadgeInfo(deweyCode);
  const paletteClass = getPaletteClass(dewey.className);
  const variant = hashTitleVariant(title, author);
  const styles = SIZE_STYLES[size];
  const displayType = materialType
    ? MATERIAL_TYPE_LABELS_TR[materialType]
    : null;
  const displayStamp =
    dewey.label !== "—" ? dewey.label : displayType ? displayType.slice(0, 3).toUpperCase() : "FRB";

  if (coverDataUrl) {
    return (
      <div
        aria-hidden="true"
        data-testid="book-cover"
        data-cover-size={size}
        data-has-image="true"
        className={`relative shrink-0 overflow-hidden rounded-l-[2px] rounded-r-[5px] border select-none ${styles.box} ${className}`}
        style={{
          borderColor: "var(--farabi-border)",
          backgroundColor: "var(--farabi-surface-subtle)",
        }}
      >
        <img
          src={coverDataUrl}
          alt=""
          className="h-full w-full object-cover"
          data-testid="book-cover-image"
        />
        {/* Subtle left cloth-bound spine crease */}
        <span className="farabi-cover-spine absolute inset-y-0 left-0 w-1.5 border-r border-black/15 pointer-events-none" />
        {dewey.label !== "—" && (
          <span
            className={`absolute bottom-1 right-1 rounded px-1 py-0.5 font-mono font-bold tabular-nums leading-none pointer-events-none ${styles.stamp}`}
            style={{
              backgroundColor: "var(--farabi-surface)",
              color: "var(--farabi-text)",
              border: "1px solid var(--farabi-border)",
            }}
          >
            {dewey.label}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      data-testid="book-cover"
      data-cover-size={size}
      data-has-image="false"
      data-cover-variant={variant}
      className={`relative shrink-0 overflow-hidden rounded-l-[2px] rounded-r-[5px] border select-none ${styles.box} ${paletteClass} farabi-cover-variant-${variant} ${className}`}
    >
      {/* Left cloth-bound spine crease */}
      <span className="farabi-cover-spine absolute inset-y-0 left-0 w-2 border-r border-black/10" />

      {/* Decorative top rule variation */}
      {variant === 1 && (
        <span
          className="pointer-events-none absolute top-0 left-2 right-0 h-1 opacity-35"
          style={{ backgroundColor: "currentColor" }}
        />
      )}
      {variant === 2 && (
        <span
          className="pointer-events-none absolute top-2 right-2 h-2 w-2 rounded-full opacity-35"
          style={{ backgroundColor: "currentColor" }}
        />
      )}

      {/* Subtle inner editorial hairline frame */}
      <div
        className={`relative h-full w-full flex flex-col justify-between ${styles.padding}`}
      >
        <div className="min-w-0 flex-1 flex flex-col justify-start gap-1 border-b border-current/20 pb-1">
          {styles.showType && displayType && (
            <span className={`${styles.typeLabel} font-semibold opacity-75 truncate`}>
              {displayType}
            </span>
          )}
          <span
            className={`font-editorial font-bold break-words ${styles.title}`}
          >
            {title}
          </span>
        </div>

        <div className="pt-1 flex flex-col gap-0.5 min-w-0">
          {styles.showAuthor && author && (
            <span className={`${styles.author} font-medium opacity-80`}>
              {author}
            </span>
          )}
          <div className="flex items-center justify-between gap-1">
            <span
              className={`font-mono font-bold tabular-nums leading-none ${styles.stamp}`}
            >
              {displayStamp}
            </span>
            {size !== "sm" && <CoverOrnament variant={variant} />}
          </div>
        </div>
      </div>
    </div>
  );
}
