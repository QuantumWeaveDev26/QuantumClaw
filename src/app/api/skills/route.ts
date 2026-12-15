import { NextRequest, NextResponse } from 'next/server';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { fetchAndSaveSkillContent, getSkillById, listSkills } from '@/lib/skills';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const q = searchParams.get('q') || '';
    const category = searchParams.get('category') || '';
    const enabledOnly =
      searchParams.get('enabledOnly') === 'true' || searchParams.get('enabledOnly') === '1';
    const limit = Number(searchParams.get('limit')) || 48;
    const offset = Number(searchParams.get('offset')) || 0;

    const state = getWorkspace();
    const result = listSkills({
      q,
      category,
      enabledOnly,
      limit,
      offset,
      enabledSkillIds: state.enabledSkillIds,
      savedSkills: state.savedSkills,
    });

    return NextResponse.json({
      ok: true,
      ...result,
      enabledSkillIds: state.enabledSkillIds,
      savedSkillIds: Object.keys(state.savedSkills || {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to list skills';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action?: string;
      skillId?: string;
      enabled?: boolean;
      forceRefresh?: boolean;
    };

    const skillId = String(body.skillId || '').trim();
    if (!skillId) {
      return NextResponse.json({ ok: false, error: 'skillId is required.' }, { status: 400 });
    }

    const skill = getSkillById(skillId);
    if (!skill) {
      return NextResponse.json(
        { ok: false, error: `Skill "${skillId}" not found in catalog.` },
        { status: 404 }
      );
    }

    const state = getWorkspace();
    const action = (body.action || 'toggle').toLowerCase();

    if (action === 'fetch' || action === 'save' || action === 'fetch_and_save') {
      const fetchRes = await fetchAndSaveSkillContent(skillId, state, {
        forceRefresh: Boolean(body.forceRefresh),
      });
      saveWorkspace(state);
      return NextResponse.json({
        ok: fetchRes.ok,
        skillId,
        enabled: state.enabledSkillIds.includes(skillId),
        saved: Boolean(state.savedSkills[skillId]?.content),
        content: fetchRes.content,
        fetchedAt: fetchRes.fetchedAt,
        sourceUrl: fetchRes.sourceUrl,
        fromCache: fetchRes.fromCache,
        fallback: fetchRes.fallback,
        enabledSkillIds: state.enabledSkillIds,
        savedSkillsCount: Object.keys(state.savedSkills).length,
      });
    }

    if (action === 'enable_and_save') {
      if (!state.enabledSkillIds.includes(skillId)) {
        state.enabledSkillIds.push(skillId);
      }
      const fetchRes = await fetchAndSaveSkillContent(skillId, state, {
        forceRefresh: Boolean(body.forceRefresh),
      });
      saveWorkspace(state);
      return NextResponse.json({
        ok: fetchRes.ok,
        skillId,
        enabled: true,
        saved: Boolean(state.savedSkills[skillId]?.content),
        content: fetchRes.content,
        fetchedAt: fetchRes.fetchedAt,
        sourceUrl: fetchRes.sourceUrl,
        fromCache: fetchRes.fromCache,
        fallback: fetchRes.fallback,
        enabledSkillIds: state.enabledSkillIds,
        savedSkillsCount: Object.keys(state.savedSkills).length,
      });
    }

    // toggle / enable / disable
    const currentlyEnabled = state.enabledSkillIds.includes(skillId);
    let nextEnabled: boolean;
    if (action === 'enable') {
      nextEnabled = true;
    } else if (action === 'disable') {
      nextEnabled = false;
    } else if (typeof body.enabled === 'boolean') {
      nextEnabled = body.enabled;
    } else {
      nextEnabled = !currentlyEnabled;
    }

    if (nextEnabled && !currentlyEnabled) {
      state.enabledSkillIds.push(skillId);
    } else if (!nextEnabled && currentlyEnabled) {
      state.enabledSkillIds = state.enabledSkillIds.filter((id) => id !== skillId);
    }

    saveWorkspace(state);

    return NextResponse.json({
      ok: true,
      skillId,
      enabled: nextEnabled,
      saved: Boolean(state.savedSkills[skillId]?.content),
      enabledSkillIds: state.enabledSkillIds,
      savedSkillsCount: Object.keys(state.savedSkills).length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to update skill';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
