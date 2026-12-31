import { NextRequest, NextResponse } from 'next/server';
import { getRequestUserId } from '@/lib/tenants';
import { getWorkspace, saveWorkspace } from '@/lib/store';
import { sendMetaCloudWhatsAppMessage } from '@/lib/meta-cloud-wa';
import {
  browserClickByTextOrSelector,
  browserClickCoords,
  browserCloseSession,
  browserCompleteHumanTakeover,
  browserGetScreenshotJpeg,
  browserGoBack,
  browserOpenUrl,
  browserPressKey,
  browserReload,
  browserScroll,
  browserTypeHuman,
  getBrowserSessionStatus,
} from '@/lib/cloud-browser';

export const dynamic = 'force-dynamic';

type BrowserActionBody = {
  action?: 'open' | 'click' | 'type' | 'key' | 'scroll' | 'back' | 'reload' | 'handback' | 'close';
  url?: string;
  x?: number;
  y?: number;
  target?: string;
  text?: string;
  key?: string;
  deltaY?: number;
  prompt?: string;
};

export async function GET(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    const wantsScreenshot = req.nextUrl.searchParams.get('screenshot') === '1';

    if (wantsScreenshot) {
      const jpeg = await browserGetScreenshotJpeg(userId);
      if (!jpeg) {
        return NextResponse.json(
          { ok: false, error: 'No active browser session.' },
          { status: 404, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return new NextResponse(new Uint8Array(jpeg), {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
          'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
        },
      });
    }

    return NextResponse.json(
      { ok: true, status: getBrowserSessionStatus(userId) },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Browser status check failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const userId = getRequestUserId(req);
    let body: BrowserActionBody = {};
    try {
      body = (await req.json()) as BrowserActionBody;
    } catch {
      return NextResponse.json({ ok: false, error: 'Invalid JSON request body.' }, { status: 400 });
    }

    const action = body.action;
    if (!action) {
      return NextResponse.json({ ok: false, error: 'Action is required.' }, { status: 400 });
    }

    switch (action) {
      case 'open': {
        const result = await browserOpenUrl(userId, String(body.url || ''));
        return NextResponse.json(
          { ...result, status: getBrowserSessionStatus(userId) },
          { status: result.ok ? 200 : 400 }
        );
      }

      case 'click': {
        const result =
          typeof body.x === 'number' && typeof body.y === 'number'
            ? await browserClickCoords(userId, body.x, body.y)
            : await browserClickByTextOrSelector(userId, String(body.target || ''));
        return NextResponse.json(
          { ...result, status: getBrowserSessionStatus(userId) },
          { status: result.ok ? 200 : 400 }
        );
      }

      case 'type': {
        const result = await browserTypeHuman(userId, String(body.text ?? ''));
        return NextResponse.json(
          { ...result, status: getBrowserSessionStatus(userId) },
          { status: result.ok ? 200 : 400 }
        );
      }

      case 'key': {
        const result = await browserPressKey(userId, String(body.key || ''));
        return NextResponse.json(
          { ...result, status: getBrowserSessionStatus(userId) },
          { status: result.ok ? 200 : 400 }
        );
      }

      case 'scroll': {
        const result = await browserScroll(userId, typeof body.deltaY === 'number' ? body.deltaY : 320);
        return NextResponse.json(
          { ...result, status: getBrowserSessionStatus(userId) },
          { status: result.ok ? 200 : 400 }
        );
      }

      case 'back': {
        const result = await browserGoBack(userId);
        return NextResponse.json(
          { ...result, status: getBrowserSessionStatus(userId) },
          { status: result.ok ? 200 : 400 }
        );
      }

      case 'reload': {
        const result = await browserReload(userId);
        return NextResponse.json(
          { ...result, status: getBrowserSessionStatus(userId) },
          { status: result.ok ? 200 : 400 }
        );
      }

      case 'close': {
        await browserCloseSession(userId);
        return NextResponse.json({ ok: true, status: getBrowserSessionStatus(userId) });
      }

      case 'handback': {
        const completed = await browserCompleteHumanTakeover(userId);
        const resumePrompt = (completed.resumePrompt || body.prompt || '').trim();

        if (!resumePrompt) {
          return NextResponse.json({
            ok: completed.ok,
            handedBack: true,
            reply: null,
            sentToWhatsApp: false,
            url: completed.url,
            title: completed.title,
            error: completed.error,
            status: getBrowserSessionStatus(userId),
          });
        }

        const state = getWorkspace(userId);
        const targetPhone = (completed.senderPhone || state.settings.ownerPhone || '').replace(/[^\d]/g, '');
        const pageSnippet = completed.visibleText.slice(0, 6000);

        const handbackPrompt = [
          `The user just completed login/OTP on the live Cloud Browser and clicked "Done — Hand Back to Qone".`,
          `Current browser URL: ${completed.url || '(unknown)'}`,
          `Current page title: ${completed.title || '(untitled)'}`,
          ``,
          `Initial visible page snapshot:`,
          pageSnippet || '(Page had no readable text — call browser_read_page now.)',
          ``,
          `IMPORTANT: Do NOT stop at just the currently selected account/tab on this first screen! Actively explore the logged-in portal using browser_read_page, browser_scroll (to uncover any hidden items in sidebars/lists), browser_click, and browser_click_each_and_read (e.g., click every linked number/account/tab and click "View plan" or "Details" if needed) so you gather complete, verified per-item facts before replying.`,
          ``,
          `Now resume and answer the user's original request thoroughly and accurately:`,
          resumePrompt,
        ].join('\n');

        // Dynamic import prevents any circular dependency with agent-brain
        const { runQuantumClawAgent } = await import('@/lib/agent-brain');
        const userTime = new Date().toISOString();
        const agentResult = await runQuantumClawAgent({
          state,
          userId,
          prompt: handbackPrompt,
          senderName: state.settings.ownerName,
          senderPhone: targetPhone || undefined,
          source: targetPhone ? 'self_chat' : 'web_agent',
        });

        let sentToWhatsApp = false;
        let whatsappError: string | undefined;
        if (targetPhone && agentResult.reply) {
          const waRes = await sendMetaCloudWhatsAppMessage(targetPhone, agentResult.reply).catch((err) => ({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          }));
          sentToWhatsApp = Boolean(waRes.ok);
          if (!waRes.ok) whatsappError = waRes.error;
        }

        if (!Array.isArray(state.agentHistory)) state.agentHistory = [];
        state.agentHistory.push(
          {
            role: 'user',
            text: `[Live Browser Handback — ${completed.url || 'active tab'}] ${resumePrompt}`.slice(0, 600),
            time: userTime,
          },
          {
            role: 'assistant',
            text: (agentResult.reply || '').slice(0, 1200),
            time: new Date().toISOString(),
          }
        );
        if (state.agentHistory.length > 50) {
          state.agentHistory = state.agentHistory.slice(-50);
        }
        saveWorkspace(state, userId);

        return NextResponse.json({
          ok: true,
          handedBack: true,
          reply: agentResult.reply,
          sentToWhatsApp,
          whatsappError,
          url: completed.url,
          title: completed.title,
          status: getBrowserSessionStatus(userId),
        });
      }

      default:
        return NextResponse.json({ ok: false, error: `Unsupported action: "${String(action)}"` }, { status: 400 });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Browser action failed';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
