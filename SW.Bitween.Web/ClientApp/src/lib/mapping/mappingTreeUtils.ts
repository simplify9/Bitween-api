import { ArrayMapping, FieldMapping } from './types';
import { TreeNode } from './mappingPreview';

// ─── Helper: check if a field mapping has any value assigned ────────────────────

export function isFieldMappingPopulated(m: FieldMapping | undefined): boolean {
  if (!m) return false;
  return !!(
    m.source ||
    m.fixedValue !== undefined ||
    m.partnerPropKey !== undefined ||
    (m.globalSetId && m.globalKey) ||
    (m.lookupDictionary?.entries?.length ?? 0) > 0 ||
    m.valuesSetId
  );
}

// ─── Helper: resolve full target prefix for a nested ArrayMapping ─────────────

export function getFullTargetPrefix(amId: string, allMappings: ArrayMapping[]): string {
  const am = allMappings.find((m) => m.id === amId);
  if (!am) return '';
  if (!am.parentArrayId) return am.target;
  return `${getFullTargetPrefix(am.parentArrayId, allMappings)}[*].${am.target}`;
}

// ─── Helper: build tree from flat target paths ────────────────────────────────

export function buildMappingTree(targetPaths: string[]): TreeNode[] {
  const root: TreeNode[] = [];

  for (const path of targetPaths) {
    const parts = path.split('.');
    insertNode(root, parts, 0, '');
  }

  return root;
}

export function insertNode(
  nodes: TreeNode[],
  parts: string[],
  depth: number,
  parentPath: string
): void {
  if (parts.length === 0) return;
  const rawPart = parts[0];
  const isArray = rawPart.includes('[*]') || rawPart.includes('[]');
  // When rawPart is purely '[*]' (root array), key would be empty - use 'root' to match
  // the synthetic node created by buildTree() so isRootArrayNode detection works correctly.
  const key = rawPart.replace(/\[\*\]|\[\]/g, '') || 'root';
  const currentPath = parentPath ? `${parentPath}.${rawPart}` : rawPart;

  let existing = nodes.find((n) => n.key === key);
  if (parts.length === 1) {
    if (!existing) {
      nodes.push({ key, path: currentPath, type: 'leaf', children: [] });
    }
    return;
  }

  if (!existing) {
    existing = { key, path: currentPath, type: isArray ? 'array' : 'object', children: [] };
    nodes.push(existing);
  } else if (existing.type === 'leaf') {
    // Upgrade leaf to container when it gains children
    existing.type = isArray ? 'array' : 'object';
  }
  insertNode(existing.children, parts.slice(1), depth + 1, currentPath);
}

// ─── Fields as a whole, list fields included ─────────────────────────────────

const listPrefix = (am: ArrayMapping, all: ArrayMapping[]) =>
  am.isRootOutput ? '[*].' : `${getFullTargetPrefix(am.id, all)}[*].`;

/**
 * Every field the mapping writes, by its full target. A list's fields live in its list mapping
 * (after a reload, only there), and one the output has but the list leaves out comes back
 * without a source. A list of fixed or primitive items writes its own, so none are reported.
 */
export function allFieldMappings(fields: FieldMapping[], lists: ArrayMapping[]): FieldMapping[] {
  const active = lists
    .filter((am) => am.isRootOutput || am.target)
    .map((am) => ({ am, prefix: listPrefix(am, lists) }))
    .sort((a, b) => b.prefix.length - a.prefix.length);
  const owner = (target: string) => active.find((l) => target.startsWith(l.prefix));
  const out = fields.filter((m) => !owner(m.target));

  for (const { am, prefix } of active) {
    if (am.fixedItems?.length || am.primitiveItems != null) continue;
    const childTargets = lists.filter((c) => c.parentArrayId === am.id).map((c) => c.target);
    const expected = fields
      .filter((m) => owner(m.target)?.am === am)
      .map((m) => m.target.slice(prefix.length))
      .filter((t) => !childTargets.some((c) => t === c || t.startsWith(`${c}[*]`)));
    out.push(...am.mappings.map((m) => ({ ...m, target: m.target && prefix + m.target })));
    for (const rel of new Set(expected))
      if (!am.mappings.some((m) => m.target === rel))
        out.push({ id: `${am.id}:${rel}`, target: prefix + rel, source: '' });
  }
  return out;
}

/** The source fields something reads, spelled as the source tree spells them. */
export function usedSourcePaths(fields: FieldMapping[], lists: ArrayMapping[], rootIsList: boolean): Set<string> {
  const sourceOf = (am: ArrayMapping): string => {
    const parent = lists.find((p) => p.id === am.parentArrayId);
    return parent ? `${sourceOf(parent)}[*].${am.source}` : am.source;
  };
  const used = new Set(fields.map((m) => m.source));
  for (const am of lists)
    for (const m of am.mappings) {
      // The fields of a list at the root of the document are listed by their own names.
      if (m.isRootSource || rootIsList) used.add(m.source);
      used.add(`${sourceOf(am)}[*].${m.source}`);
    }
  used.delete('');
  return used;
}
