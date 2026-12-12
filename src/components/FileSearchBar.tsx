import type { ReactNode, RefObject } from 'react';
import { ArrowUpDown, Search, X } from 'lucide-react';
import type { FileCategory, FileSort } from '../types';

export type SearchMode = 'keyword' | 'ai';

const CATEGORY_OPTIONS: { value: FileCategory; label: string }[] = [
  { value: 'all', label: 'Wszystkie' },
  { value: 'image', label: 'Obrazy' },
  { value: 'video', label: 'Wideo' },
  { value: 'document', label: 'Dokumenty' },
  { value: 'other', label: 'Inne' },
];

const SORT_OPTIONS: { value: FileSort; label: string }[] = [
  { value: 'newest', label: 'Najnowsze' },
  { value: 'oldest', label: 'Najstarsze' },
  { value: 'name_asc', label: 'Nazwa A–Z' },
  { value: 'name_desc', label: 'Nazwa Z–A' },
  { value: 'size_desc', label: 'Rozmiar malejąco' },
  { value: 'size_asc', label: 'Rozmiar rosnąco' },
];

interface FileSearchBarProps {
  query: string;
  onQueryChange: (value: string) => void;
  category: FileCategory;
  onCategoryChange: (value: FileCategory) => void;
  sort: FileSort;
  onSortChange: (value: FileSort) => void;
  resultCount: number;
  loading: boolean;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** Slot pozwalający w przyszłości podłączyć przełącznik trybu wyszukiwania (np. semantyczne AI). */
  searchMode?: SearchMode;
  modeSlot?: ReactNode;
}

function formatFileCount(count: number): string {
  if (count === 1) return '1 plik';
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} pliki`;
  }
  return `${count} plików`;
}

export function FileSearchBar({
  query,
  onQueryChange,
  category,
  onCategoryChange,
  sort,
  onSortChange,
  resultCount,
  loading,
  hasActiveFilters,
  onResetFilters,
  inputRef,
  searchMode = 'keyword',
  modeSlot,
}: FileSearchBarProps) {
  return (
    <section className="card search-panel" aria-label="Wyszukiwanie i filtrowanie plików" data-search-mode={searchMode}>
      <div className="search-top-row">
        <div className="search-input-wrap">
          <Search size={17} className="search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (query) {
                  onQueryChange('');
                } else {
                  inputRef.current?.blur();
                }
              }
            }}
            placeholder="Szukaj po nazwie pliku lub typie MIME…"
            aria-label="Szukaj plików"
          />
          {query ? (
            <button
              type="button"
              className="search-clear-btn"
              onClick={() => {
                onQueryChange('');
                inputRef.current?.focus();
              }}
              aria-label="Wyczyść wyszukiwanie"
              title="Wyczyść"
            >
              <X size={15} />
            </button>
          ) : (
            <kbd className="search-kbd" title="Skrót klawiszowy: / lub Ctrl+K">
              /
            </kbd>
          )}
        </div>

        {modeSlot && <div className="search-mode-slot">{modeSlot}</div>}

        <label className="sort-control">
          <ArrowUpDown size={15} aria-hidden="true" />
          <select
            aria-label="Sortowanie plików"
            value={sort}
            onChange={(e) => onSortChange(e.target.value as FileSort)}
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="search-bottom-row">
        <div className="filter-chips" role="group" aria-label="Filtr kategorii">
          {CATEGORY_OPTIONS.map((opt) => {
            const active = category === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`filter-chip ${active ? 'active' : ''}`}
                aria-pressed={active}
                onClick={() => onCategoryChange(opt.value)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="search-meta">
          <span className="result-count" aria-live="polite">
            {loading ? 'Odświeżanie…' : `Wyniki: ${formatFileCount(resultCount)}`}
          </span>
          {hasActiveFilters && (
            <button type="button" className="btn-link" onClick={onResetFilters}>
              Wyczyść filtry
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
