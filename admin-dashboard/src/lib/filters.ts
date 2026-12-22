export type DatePreset = '24h' | '7d' | '30d' | 'custom' | 'all';

export type SharedFilters = {
  q: string;
  preset: DatePreset;
  from: string;
  to: string;
  department: string[];
  pc_group: string[];
  location: string[];
  status: string[];
};

export const STATUS_LABELS: Record<string, string> = { reporting: 'Reporting', delayed: 'Delayed', offline: 'Offline' };
export const STATUS_HELP: Record<string, string> = {
  reporting: 'Last contact within 5 minutes.',
  delayed: 'Last contact 5-30 minutes ago.',
  offline: 'No contact for 30+ minutes (or never seen).',
};

export function defaultFilters(): SharedFilters {
  return { q: '', preset: '7d', from: '', to: '', department: [], pc_group: [], location: [], status: [] };
}

export function parseFilters(sp: URLSearchParams): SharedFilters {
  const d = defaultFilters();
  const preset = sp.get('preset') as DatePreset | null;
  if (preset && ['24h','7d','30d','custom','all'].includes(preset)) d.preset = preset;
  d.q = sp.get('q') || '';
  d.from = sp.get('from') || '';
  d.to = sp.get('to') || '';
  d.department = sp.getAll('department');
  d.pc_group = sp.getAll('pc_group');
  d.location = sp.getAll('location');
  d.status = sp.getAll('status');
  // if explicit from/to but no preset, treat as custom
  if (!preset && (d.from || d.to)) d.preset = 'custom';
  return d;
}

export function filtersToSearchParams(f: SharedFilters): URLSearchParams {
  const sp = new URLSearchParams();
  if (f.q.trim()) sp.set('q', f.q.trim());
  sp.set('preset', f.preset);
  if (f.preset === 'custom') {
    if (f.from) sp.set('from', f.from);
    if (f.to) sp.set('to', f.to);
  }
  for (const v of f.department) sp.append('department', v);
  for (const v of f.pc_group) sp.append('pc_group', v);
  for (const v of f.location) sp.append('location', v);
  for (const v of f.status) sp.append('status', v);
  return sp;
}

export function resolveRange(f: SharedFilters): { from?: string; to?: string } {
  const now = Date.now();
  if (f.preset === '24h') return { from: new Date(now - 24*3600_000).toISOString(), to: new Date(now).toISOString() };
  if (f.preset === '7d') return { from: new Date(now - 7*24*3600_000).toISOString(), to: new Date(now).toISOString() };
  if (f.preset === '30d') return { from: new Date(now - 30*24*3600_000).toISOString(), to: new Date(now).toISOString() };
  if (f.preset === 'custom') {
    const out: { from?: string; to?: string } = {};
    if (f.from) out.from = new Date(f.from).toISOString();
    if (f.to) out.to = new Date(f.to).toISOString();
    return out;
  }
  return {};
}

export function activeFilterChips(f: SharedFilters): { key: string; label: string; onRemoveKey: keyof SharedFilters | 'from'|'to'; value?: string }[] {
  const chips: { key: string; label: string; onRemoveKey: keyof SharedFilters | 'from'|'to'; value?: string }[] = [];
  if (f.q.trim()) chips.push({ key: 'q', label: `Search: ${f.q.trim()}`, onRemoveKey: 'q' });
  if (f.preset !== '7d') {
    const label = f.preset === 'custom' ? `Date: ${f.from || '…'} to ${f.to || '…'}` : `Date: ${f.preset === 'all' ? 'All time' : f.preset}`;
    chips.push({ key: 'preset', label, onRemoveKey: 'preset' });
  }
  for (const v of f.department) chips.push({ key: `d:${v}`, label: `Department: ${v}`, onRemoveKey: 'department', value: v });
  for (const v of f.pc_group) chips.push({ key: `g:${v}`, label: `PC Group: ${v}`, onRemoveKey: 'pc_group', value: v });
  for (const v of f.location) chips.push({ key: `l:${v}`, label: `Location: ${v}`, onRemoveKey: 'location', value: v });
  for (const v of f.status) chips.push({ key: `s:${v}`, label: `Status: ${STATUS_LABELS[v] || v}`, onRemoveKey: 'status', value: v });
  return chips;
}

export function removeChip(f: SharedFilters, chip: { onRemoveKey: keyof SharedFilters | 'from'|'to'; value?: string }): SharedFilters {
  const n = { ...f, department:[...f.department], pc_group:[...f.pc_group], location:[...f.location], status:[...f.status] };
  if (chip.onRemoveKey === 'q') n.q = '';
  else if (chip.onRemoveKey === 'preset') { n.preset = '7d'; n.from=''; n.to=''; }
  else if (chip.onRemoveKey === 'from') n.from = '';
  else if (chip.onRemoveKey === 'to') n.to = '';
  else {
    const k = chip.onRemoveKey as 'department'|'pc_group'|'location'|'status';
    n[k] = n[k].filter(x => x !== chip.value);
  }
  return n;
}

export function hasActiveFilters(f: SharedFilters): boolean {
  return !!(f.q.trim() || f.preset !== '7d' || f.department.length || f.pc_group.length || f.location.length || f.status.length);
}

export function fmtRangeLabel(f: SharedFilters): string {
  if (f.preset === '24h') return 'Last 24 hours';
  if (f.preset === '7d') return 'Last 7 days';
  if (f.preset === '30d') return 'Last 30 days';
  if (f.preset === 'all') return 'All time';
  const fmt = (v: string) => v ? new Date(v).toLocaleString() : '…';
  return `Custom: ${fmt(f.from)} to ${fmt(f.to)}`;
}

export function toCsv(rows: Record<string, unknown>[], columns: { key: string; label: string }[]): string {
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g,'""')}"` : s;
  };
  const header = columns.map(c => esc(c.label)).join(',');
  const body = rows.map(r => columns.map(c => esc(r[c.key])).join(',')).join('\n');
  return header + '\n' + body;
}

export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8') {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}
