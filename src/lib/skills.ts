import fs from 'fs';
import path from 'path';
import { ClawWorkspace, SkillItem } from './types';

const CATALOG_PATH = path.join(process.cwd(), 'data', 'skills-catalog.json');

let cachedCatalog: SkillItem[] | null = null;
let cachedCategories: string[] | null = null;
let cachedCategoryCounts: Record<string, number> | null = null;

export function loadSkillsCatalog(): SkillItem[] {
  if (cachedCatalog) return cachedCatalog;
  try {
    if (fs.existsSync(CATALOG_PATH)) {
      const raw = fs.readFileSync(CATALOG_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        cachedCatalog = parsed as SkillItem[];
      } else {
        cachedCatalog = [];
      }
    } else {
      cachedCatalog = [];
    }
  } catch {
    cachedCatalog = [];
  }

  const counts: Record<string, number> = {};
  for (const item of cachedCatalog) {
    const cat = item.category || 'general';
    counts[cat] = (counts[cat] || 0) + 1;
  }
  cachedCategoryCounts = counts;
  cachedCategories = Object.keys(counts).sort((a, b) => a.localeCompare(b));

  return cachedCatalog;
}

export function getSkillById(skillId: string): SkillItem | undefined {
  const catalog = loadSkillsCatalog();
  return catalog.find((s) => s.id === skillId);
}

export interface ListSkillsParams {
  q?: string;
  category?: string;
  enabledOnly?: boolean;
  limit?: number;
  offset?: number;
  enabledSkillIds?: string[];
  savedSkills?: Record<string, { content: string; fetchedAt: string }>;
}

export interface EnrichedSkillItem extends SkillItem {
  enabled: boolean;
  saved: boolean;
  savedAt?: string;
}

export interface ListSkillsResult {
  total: number;
  catalogTotal: number;
  categories: string[];
  categoryCounts: Record<string, number>;
  items: EnrichedSkillItem[];
}

export function listSkills(params: ListSkillsParams = {}): ListSkillsResult {
  const catalog = loadSkillsCatalog();
  const categories = cachedCategories || [];
  const categoryCounts = cachedCategoryCounts || {};

  const enabledSet = new Set(params.enabledSkillIds || []);
  const savedMap = params.savedSkills || {};
  const q = (params.q || '').trim().toLowerCase();
  const category = (params.category || '').trim();
  const enabledOnly = Boolean(params.enabledOnly);
  const limit = Math.min(Math.max(Number(params.limit) || 48, 1), 250);
  const offset = Math.max(Number(params.offset) || 0, 0);

  let filtered = catalog;

  if (enabledOnly) {
    filtered = filtered.filter((s) => enabledSet.has(s.id));
  }

  if (category && category !== 'all') {
    filtered = filtered.filter((s) => s.category === category);
  }

  if (q) {
    const terms = q.split(/\s+/).filter(Boolean);
    filtered = filtered.filter((s) => {
      const haystack = `${s.id} ${s.name} ${s.category} ${s.description} ${s.path}`.toLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }

  const sorted = [...filtered].sort((a, b) => {
    if (q) {
      const aExact = a.id.toLowerCase() === q || a.name.toLowerCase() === q ? 1 : 0;
      const bExact = b.id.toLowerCase() === q || b.name.toLowerCase() === q ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;

      const aStarts = a.name.toLowerCase().startsWith(q) ? 1 : 0;
      const bStarts = b.name.toLowerCase().startsWith(q) ? 1 : 0;
      if (aStarts !== bStarts) return bStarts - aStarts;
    }
    return (b.downloads || 0) - (a.downloads || 0);
  });

  const sliced = sorted.slice(offset, offset + limit).map<EnrichedSkillItem>((item) => {
    const saved = savedMap[item.id];
    return {
      ...item,
      content: saved?.content || item.content || '',
      enabled: enabledSet.has(item.id),
      saved: Boolean(saved?.content),
      savedAt: saved?.fetchedAt,
    };
  });

  return {
    total: filtered.length,
    catalogTotal: catalog.length,
    categories,
    categoryCounts,
    items: sliced,
  };
}

export interface FetchSkillResult {
  ok: boolean;
  skillId: string;
  content: string;
  fetchedAt: string;
  sourceUrl?: string;
  fromCache?: boolean;
  fallback?: boolean;
  error?: string;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 10000): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': 'QuantumClaw/1.0' },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const text = await res.text();
    return text.trim().length > 0 ? text : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchAndSaveSkillContent(
  skillId: string,
  state: ClawWorkspace,
  options: { forceRefresh?: boolean } = {}
): Promise<FetchSkillResult> {
  const skill = getSkillById(skillId);
  if (!skill) {
    return {
      ok: false,
      skillId,
      content: '',
      fetchedAt: new Date().toISOString(),
      error: `Skill "${skillId}" not found in catalog.`,
    };
  }

  const existing = state.savedSkills[skillId];
  if (existing?.content && !options.forceRefresh) {
    return {
      ok: true,
      skillId,
      content: existing.content,
      fetchedAt: existing.fetchedAt,
      fromCache: true,
    };
  }

  const cleanPath = (skill.path || `${skill.category}/${skill.id}`).replace(/^\/+|\/+$/g, '');
  const candidateUrls = Array.from(
    new Set([
      `https://raw.githubusercontent.com/davila7/claude-code-templates/main/cli-tool/components/skills/${cleanPath}/SKILL.md`,
      `https://raw.githubusercontent.com/davila7/claude-code-templates/main/cli-tool/components/skills/${skill.category}/${skill.id}/SKILL.md`,
      `https://raw.githubusercontent.com/davila7/claude-code-templates/main/cli-tool/components/skills/${cleanPath}.md`,
      `https://raw.githubusercontent.com/davila7/claude-code-templates/main/cli-tool/components/skills/${skill.id}/SKILL.md`,
    ])
  );

  for (const url of candidateUrls) {
    const text = await fetchTextWithTimeout(url, 10000);
    if (text) {
      const fetchedAt = new Date().toISOString();
      state.savedSkills[skillId] = { content: text, fetchedAt };
      return {
        ok: true,
        skillId,
        content: text,
        fetchedAt,
        sourceUrl: url,
        fromCache: false,
      };
    }
  }

  if (existing?.content) {
    return {
      ok: true,
      skillId,
      content: existing.content,
      fetchedAt: existing.fetchedAt,
      fromCache: true,
    };
  }

  // Offline / unreachable fallback built from catalog metadata
  const fallbackContent = [
    `# ${skill.name}`,
    '',
    `- **Category:** ${skill.category}`,
    `- **Catalog Path:** ${skill.path}`,
    '',
    '## Description',
    skill.description || 'Specialized agent skill from the aitmpl.com catalog.',
    '',
    '## Usage Guidance',
    `Apply the domain expertise and best practices of **${skill.name}** when responding to relevant executive, technical, or operational requests.`,
  ].join('\n');

  const fetchedAt = new Date().toISOString();
  state.savedSkills[skillId] = { content: fallbackContent, fetchedAt };

  return {
    ok: true,
    skillId,
    content: fallbackContent,
    fetchedAt,
    fallback: true,
  };
}

export function getActiveSkillsPrompt(state: ClawWorkspace, maxTotalChars = 6000): string {
  const enabledIds = state.enabledSkillIds || [];
  if (enabledIds.length === 0) return '';

  const catalog = loadSkillsCatalog();
  const byId = new Map<string, SkillItem>(catalog.map((s) => [s.id, s]));

  const sections: string[] = [];
  let usedChars = 0;
  const perSkillBudget = Math.max(400, Math.floor(maxTotalChars / Math.min(enabledIds.length, 6)));

  for (const id of enabledIds) {
    const skill = byId.get(id);
    if (!skill) continue;

    const savedBody = state.savedSkills?.[id]?.content?.trim() || '';
    const snippet = savedBody
      ? savedBody.slice(0, perSkillBudget) + (savedBody.length > perSkillBudget ? '\n...[truncated]' : '')
      : skill.description;

    const block = `### Skill: ${skill.name} (${skill.category})\n${snippet}`;
    if (usedChars + block.length > maxTotalChars && sections.length > 0) {
      break;
    }
    sections.push(block);
    usedChars += block.length;
  }

  if (sections.length === 0) return '';

  return [
    'ACTIVE SKILLS (apply these specialized instructions when relevant to the user request):',
    ...sections,
  ].join('\n\n');
}
