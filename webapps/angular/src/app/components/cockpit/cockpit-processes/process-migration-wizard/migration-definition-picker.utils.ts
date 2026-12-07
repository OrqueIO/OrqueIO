import { ProcessDefinitionStatistics } from '../../../../services/process-definition.service';

/** One process (all versions of a process definition key) in the step 1 process list. */
export interface MigrationProcessOption {
  key: string;
  /** Name of the latest version, or the key when the process has no name. */
  name: string;
  versionCount: number;
  /** Running instances of all versions, from the statistics already loaded by the wizard. */
  runningInstances: number;
}

export type MigrationProcessFilter = 'all' | 'running' | 'same';

export interface HighlightPart {
  text: string;
  match: boolean;
}

/**
 * Groups the /process-definition/statistics rows (one per version) by key. No extra request:
 * the wizard already loads these statistics to list the process definitions.
 */
export function buildProcessOptions(stats: ProcessDefinitionStatistics[]): MigrationProcessOption[] {
  const byKey = new Map<string, { latest: ProcessDefinitionStatistics; versions: number; running: number }>();
  for (const stat of stats) {
    const key = stat.definition?.key ?? stat.key;
    const version = stat.definition?.version ?? stat.version;
    const entry = byKey.get(key);
    if (!entry) {
      byKey.set(key, { latest: stat, versions: 1, running: stat.instances ?? 0 });
      continue;
    }
    entry.versions++;
    entry.running += stat.instances ?? 0;
    if (version > (entry.latest.definition?.version ?? entry.latest.version)) {
      entry.latest = stat;
    }
  }
  return [...byKey.entries()]
    .map(([key, entry]) => ({
      key,
      name: entry.latest.definition?.name || entry.latest.name || key,
      versionCount: entry.versions,
      runningInstances: entry.running
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.key.localeCompare(b.key));
}

/** Quick filter, then case-insensitive search on the name and the key. */
export function filterProcessOptions(
  options: MigrationProcessOption[],
  query: string,
  filter: MigrationProcessFilter,
  sourceKey: string
): MigrationProcessOption[] {
  const needle = query.trim().toLowerCase();
  return options.filter(option => {
    if (filter === 'running' && option.runningInstances === 0) return false;
    if (filter === 'same' && option.key !== sourceKey) return false;
    if (!needle) return true;
    return option.name.toLowerCase().includes(needle) || option.key.toLowerCase().includes(needle);
  });
}

/** Splits the text so that every case-insensitive occurrence of the query can be highlighted. */
export function highlightParts(text: string, query: string): HighlightPart[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [{ text, match: false }];
  const parts: HighlightPart[] = [];
  const lower = text.toLowerCase();
  let from = 0;
  let index = lower.indexOf(needle, from);
  while (index !== -1) {
    if (index > from) parts.push({ text: text.slice(from, index), match: false });
    parts.push({ text: text.slice(index, index + needle.length), match: true });
    from = index + needle.length;
    index = lower.indexOf(needle, from);
  }
  if (from < text.length) parts.push({ text: text.slice(from), match: false });
  return parts;
}
