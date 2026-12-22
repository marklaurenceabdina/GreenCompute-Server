import { useEffect, useRef, useState } from 'react';
import type { DeviceFilterOptions } from '../api/types';
import { activeFilterChips, defaultFilters, removeChip, STATUS_HELP, STATUS_LABELS, type SharedFilters } from '../lib/filters';

type Opt = { value: string; count: number };
type Counts = { department: Opt[]; pc_group: Opt[]; location: Opt[]; status: Opt[] };
type Props = { value: SharedFilters; onChange: (next: SharedFilters) => void; options: DeviceFilterOptions | null; counts?: Counts; showStatus?: boolean };

function toOpts(values: string[], selected: string[], counts?: Opt[]): Opt[] {
  if (counts) return counts;
  return values.map(v => ({ value: v, count: selected.includes(v) ? 1 : 0 }));
}

function MultiSelect({ label, options, selected, onChange }: { label: string; options: Opt[]; selected: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, []);
  const toggle = (v: string) => onChange(selected.includes(v) ? selected.filter(x => x !== v) : [...selected, v]);
  const shown = q.trim() ? options.filter(o => o.value.toLowerCase().includes(q.toLowerCase())) : options;
  const allValues = options.map(o => o.value);
  return (
    <div className="ms" ref={ref}>
      <button type="button" className={selected.length ? 'chip active' : 'chip'} aria-expanded={open} onClick={() => setOpen(o => !o)}>
        {label}{selected.length > 0 && <span className="count">{selected.length}</span>} <span className="caret">▾</span>
      </button>
      {open && (
        <div className="ms-pop" role="menu">
          {options.length > 8 && <input className="ms-search" type="search" placeholder={`Search ${label.toLowerCase()}`} value={q} onChange={(e) => setQ(e.target.value)} />}
          {options.length > 0 && <div className="ms-actions"><button type="button" className="link-btn" onClick={() => onChange(allValues)}>Select all</button><button type="button" className="link-btn" onClick={() => onChange([])}>Clear</button></div>}
          {shown.length === 0 && <span className="muted small">No values</span>}
          {shown.map(o => (
            <label key={o.value} className="ms-opt" title={o.value}>
              <input type="checkbox" checked={selected.includes(o.value)} onChange={() => toggle(o.value)} />
              <span className="val">{o.value}</span>
              <span className="cnt">{o.count}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

const RANGES: Array<[SharedFilters['preset'], string]> = [['24h', '24 h'], ['7d', '7 days'], ['30d', '30 days'], ['all', 'All']];

export function FilterBar({ value, onChange, options, counts, showStatus = true }: Props) {
  const chips = activeFilterChips(value);
  const set = (patch: Partial<SharedFilters>) => onChange({ ...value, ...patch });
  const statuses = options?.statuses?.length ? options.statuses : ['reporting', 'delayed', 'offline'];
  const dirty = chips.length > 0;
  return (
    <div className="filterbar">
      <div className="fb-row">
        <input className="search" type="search" placeholder="Search name, ID, department, group, location" value={value.q} onChange={(e) => set({ q: e.target.value })} />
        <div className="seg" role="group" aria-label="Date range">
          {RANGES.map(([v, l]) => <button key={v} type="button" className={value.preset === v ? 'on' : ''} onClick={() => set({ preset: v })}>{l}</button>)}
        </div>
        <button type="button" className={value.preset === 'custom' ? 'chip active' : 'chip'} onClick={() => set({ preset: value.preset === 'custom' ? '7d' : 'custom' })}>Custom</button>
      </div>
      {value.preset === 'custom' && (
        <div className="fb-row">
          <label className="date-field"><span>From</span><input type="datetime-local" value={value.from} onChange={(e) => set({ from: e.target.value })} /></label>
          <label className="date-field"><span>To</span><input type="datetime-local" value={value.to} onChange={(e) => set({ to: e.target.value })} /></label>
        </div>
      )}
      <div className="fb-row">
        <MultiSelect label="Department" options={toOpts(options?.departments ?? [], value.department, counts?.department)} selected={value.department} onChange={(v) => set({ department: v })} />
        <MultiSelect label="PC group" options={toOpts(options?.pc_groups ?? [], value.pc_group, counts?.pc_group)} selected={value.pc_group} onChange={(v) => set({ pc_group: v })} />
        <MultiSelect label="Location" options={toOpts(options?.locations ?? [], value.location, counts?.location)} selected={value.location} onChange={(v) => set({ location: v })} />
        {showStatus && <><span className="divider" />{(counts?.status ?? statuses.map(s=>({value:s,count:0}))).map(s => (
          <button key={s.value} type="button" className={value.status.includes(s.value) ? 'chip active' : 'chip'} title={STATUS_HELP[s.value] || ''} onClick={() => set({ status: value.status.includes(s.value) ? value.status.filter(x => x !== s.value) : [...value.status, s.value] })}>
            <span className={`dot ${s.value}`} />{STATUS_LABELS[s.value] || s.value} <span className="muted small">{s.count}</span>
          </button>
        ))}</>}
        {dirty && <button type="button" className="link-btn clear-link" onClick={() => onChange(defaultFilters())}>Clear all</button>}
      </div>
      {chips.length > 0 && (
        <div className="fb-row tags">
          {chips.map(chip => (
            <span className="tag" key={chip.key}>{chip.label}<button type="button" aria-label={`Remove ${chip.label}`} onClick={() => onChange(removeChip(value, chip))}>×</button></span>
          ))}
        </div>
      )}
    </div>
  );
}
