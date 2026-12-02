"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BLANK, cellText, columnKind, compareCells, distinctValues, labelOf, rowPasses } from "@/lib/column-filter";

/**
 * Excel-style filters for every table on a report page. Click a column heading and a panel opens with
 * sort A→Z / Z→A, a search box and a tick list of the values in that column; tick what to keep. Several
 * columns can be filtered together. Works on the rows already on the page (the Excel download is unaffected).
 *
 * The tables are drawn by the server, so this only reads them and hides or reorders their rows; it never
 * rewrites a cell. Mounted once per report page, from the report tab strip.
 */

type Kind = ReturnType<typeof columnKind>;
type TableState = {
  table: HTMLTableElement;
  headers: HTMLTableCellElement[];
  rows: { el: HTMLTableRowElement; cells: string[]; index: number }[];
  kinds: Kind[];
  filters: Map<number, Set<string>>;
  sort: { column: number; direction: 1 | -1 } | null;
};

type Open = { state: TableState; column: number; left: number; top: number };

const MAX_LISTED = 1000;

export function ColumnFilters() {
  const tables = useRef<Map<HTMLTableElement, TableState>>(new Map());
  const [open, setOpen] = useState<Open | null>(null);
  const [, bump] = useState(0);

  const refresh = useCallback((state: TableState) => {
    // Rows hidden by a filter; the alternate-row tint is re-dealt over what is left showing.
    let visible = 0;
    for (const row of state.rows) {
      const show = rowPasses(row.cells, state.filters);
      row.el.hidden = !show;
      if (show) { visible += 1; row.el.dataset.zebra = visible % 2 === 0 ? "1" : "0"; } else delete row.el.dataset.zebra;
    }
    state.table.classList.toggle("xl-active", state.filters.size > 0 || state.sort !== null);
    state.headers.forEach((th, column) => {
      th.classList.toggle("xl-on", state.filters.has(column));
      if (state.sort?.column === column) th.dataset.sort = state.sort.direction === 1 ? "asc" : "desc"; else delete th.dataset.sort;
    });
    const body = state.table.tBodies[0];
    if (body) {
      const ordered = [...state.rows].sort((a, b) => {
        if (!state.sort) return a.index - b.index;
        const { column, direction } = state.sort;
        return compareCells(a.cells[column] ?? "", b.cells[column] ?? "", state.kinds[column], direction) || a.index - b.index;
      });
      for (const row of ordered) body.appendChild(row.el);
    }
    bump((n) => n + 1);
  }, []);

  const change = useCallback((state: TableState, edit: Edit) => {
    if ("sort" in edit) state.sort = edit.sort;
    else if (edit.keep) state.filters.set(edit.column, edit.keep);
    else state.filters.delete(edit.column);
    refresh(state);
  }, [refresh]);

  // Find the tables once the page is on screen and make their headings clickable.
  useEffect(() => {
    const registry = tables.current;
    const found: TableState[] = [];
    document.querySelectorAll<HTMLTableElement>("main .table-wrap table").forEach((table) => {
      const head = table.tHead?.rows[0];
      const body = table.tBodies[0];
      if (!head || !body || table.dataset.xl) return;
      const headers = [...head.cells];
      const rows = [...body.rows]
        // A single "no records" row that spans the table has nothing to filter.
        .filter((row) => row.cells.length === headers.length)
        .map((el, index) => ({ el, index, cells: [...el.cells].map((cell) => cellText(cell.innerText)) }));
      if (rows.length < 2) return;
      table.dataset.xl = "1";
      headers.forEach((th, column) => {
        if (!th.textContent?.trim()) return;
        th.dataset.xlColumn = String(column);
        th.tabIndex = 0;
        th.setAttribute("role", "button");
        th.setAttribute("aria-haspopup", "dialog");
        th.title = "Filter or sort this column";
      });
      const state: TableState = {
        table, headers, rows,
        kinds: headers.map((_, column) => columnKind(rows.map((row) => row.cells[column] ?? ""))),
        filters: new Map(), sort: null,
      };
      registry.set(table, state);
      found.push(state);
    });
    return () => {
      for (const state of found) {
        state.filters.clear();
        state.sort = null;
        refresh(state);
        state.rows.forEach((row) => { delete row.el.dataset.zebra; });
        delete state.table.dataset.xl;
        state.headers.forEach((th) => {
          delete th.dataset.xlColumn;
          th.removeAttribute("tabindex");
          th.removeAttribute("role");
          th.removeAttribute("aria-haspopup");
          th.removeAttribute("title");
        });
        registry.delete(state.table);
      }
    };
  }, [refresh]);

  // One listener for every heading: open that column's panel.
  useEffect(() => {
    function openFor(th: HTMLTableCellElement) {
      const table = th.closest("table");
      const state = table && tables.current.get(table);
      if (!state) return;
      const rect = th.getBoundingClientRect();
      const width = 280;
      const left = Math.min(Math.max(8, rect.left + window.scrollX), window.scrollX + document.documentElement.clientWidth - width - 8);
      setOpen({ state, column: Number(th.dataset.xlColumn), left, top: rect.bottom + window.scrollY + 4 });
    }
    function onClick(event: MouseEvent) {
      const th = (event.target as Element).closest<HTMLTableCellElement>("th[data-xl-column]");
      if (th) openFor(th);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(null);
      if (event.key !== "Enter" && event.key !== " ") return;
      const th = (event.target as Element).closest<HTMLTableCellElement>("th[data-xl-column]");
      if (th) { event.preventDefault(); openFor(th); }
    }
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("click", onClick); document.removeEventListener("keydown", onKey); };
  }, []);

  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <FilterPanel key={`${open.column}-${open.top}-${open.left}`} open={open} change={change} close={() => setOpen(null)} />,
    document.body,
  );
}

type Edit = { column: number; keep: Set<string> | null } | { sort: TableState["sort"] };

function FilterPanel({ open, change, close }: { open: Open; change: (state: TableState, edit: Edit) => void; close: () => void }) {
  const { state, column } = open;
  const heading = state.headers[column].textContent?.trim() ?? "";
  const values = distinctValues(state.rows.map((row) => row.cells[column] ?? ""), state.kinds[column]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set(state.filters.get(column) ?? values));
  const [search, setSearch] = useState("");
  const panel = useRef<HTMLDivElement>(null);

  // Close on a click anywhere outside the panel (the same heading again toggles it shut).
  useEffect(() => {
    function onDown(event: MouseEvent) {
      const target = event.target as Node;
      if (panel.current?.contains(target)) return;
      if ((target as Element).closest?.("th[data-xl-column]")) return;
      close();
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [close]);

  const needle = search.trim().toLowerCase();
  const shown = values.filter((value) => labelOf(value).toLowerCase().includes(needle));
  const listed = shown.slice(0, MAX_LISTED);
  const allShownTicked = shown.length > 0 && shown.every((value) => selected.has(value));

  function toggle(value: string) {
    setSelected((current) => { const next = new Set(current); if (next.has(value)) next.delete(value); else next.add(value); return next; });
  }
  function toggleShown() {
    setSelected((current) => { const next = new Set(current); for (const value of shown) { if (allShownTicked) next.delete(value); else next.add(value); } return next; });
  }
  function apply() {
    // Excel's rule: a search narrows what is ticked, so with a search typed, keep only the matches that are ticked.
    const keep = needle ? new Set(shown.filter((value) => selected.has(value))) : selected;
    change(state, { column, keep: keep.size === values.length ? null : new Set(keep) });
    close();
  }
  function sortBy(direction: 1 | -1 | null) {
    change(state, { sort: direction === null ? null : { column, direction } });
    close();
  }
  function clear() {
    change(state, { column, keep: null });
    close();
  }

  const total = state.rows.length;
  const showing = state.rows.filter((row) => !row.el.hidden).length;

  return <div ref={panel} className="xl-panel" role="dialog" aria-label={`Filter ${heading}`} style={{ left: open.left, top: open.top }}>
    <div className="xl-title">{heading}</div>
    <button type="button" className="xl-item" onClick={() => sortBy(1)}>Sort A → Z <span className="muted">(smallest / oldest first)</span></button>
    <button type="button" className="xl-item" onClick={() => sortBy(-1)}>Sort Z → A <span className="muted">(largest / newest first)</span></button>
    {state.sort?.column === column && <button type="button" className="xl-item" onClick={() => sortBy(null)}>Clear sort</button>}
    <hr />
    <input className="xl-search" type="search" placeholder="Search" value={search} onChange={(event) => setSearch(event.target.value)} autoFocus aria-label={`Search ${heading}`} />
    <div className="xl-list">
      <label className="xl-row"><input type="checkbox" checked={allShownTicked} onChange={toggleShown} /><strong>{needle ? "Select all search results" : "Select all"}</strong></label>
      {listed.map((value) => <label className="xl-row" key={value === "" ? "__blank" : value}>
        <input type="checkbox" checked={selected.has(value)} onChange={() => toggle(value)} />
        <span title={labelOf(value)}>{value === "" ? <em>{BLANK}</em> : value}</span>
      </label>)}
      {!shown.length && <p className="muted xl-none">Nothing matches.</p>}
      {shown.length > listed.length && <p className="muted xl-none">Showing the first {MAX_LISTED} of {shown.length}. Type in Search to narrow the list.</p>}
    </div>
    <div className="xl-foot">
      <span className="muted">{showing} of {total} rows</span>
      <span>
        <button type="button" className="secondary small" onClick={clear} disabled={!state.filters.has(column)}>Clear filter</button>{" "}
        <button type="button" className="small" onClick={apply} disabled={selected.size === 0}>OK</button>
      </span>
    </div>
  </div>;
}
