import fs from 'fs';
import path from 'path';
import { ClawWorkspace } from './types';

const DATA_DIR = process.env.DATA_DIR || path.join(process.cwd(), 'data');
const STATE_PATH = path.join(DATA_DIR, 'quantumclaw-state.json');

export function createInitialWorkspace(): ClawWorkspace {
  const now = new Date().toISOString();
  return {
    settings: {
      brandName: process.env.NEXT_PUBLIC_BRAND_NAME || 'QuantumClaw',
      ownerName: 'Naveen Reddy',
      ownerPhone: '919380815125',
      authorizedPhones: [
        { phone: '919380815125', name: 'Naveen Reddy', role: 'Owner' },
      ],
      commandPrefix: '/qclaw',
      approvalFirstMode: true,
      excludeGroups: true,
      morningBriefingEnabled: true,
      morningBriefingTimeIst: '09:30',
      aiProvider: 'auto',
      openaiApiKey: process.env.OPENAI_API_KEY || '',
      geminiApiKey: process.env.GEMINI_API_KEY || '',
      sarvamApiKey: process.env.SARVAM_API_KEY || '',
      webhookUrl: process.env.SMTP_WEBHOOK_URL || '',
    },
    chats: [],
    approvals: [],
    missions: [
      {
        id: 'mission-demo-1',
        title: 'Vendor Proposal Sign-Off',
        goal: 'Follow up politely every 24h until the signed agreement is received, and alert owner immediately if they ask for a price change.',
        targetName: 'Sample Vendor',
        targetPhone: '',
        deadlineIst: 'Friday 6:00 PM IST',
        status: 'paused',
        requireApproval: true,
        checkInIntervalHours: 24,
        log: [{ time: now, note: 'Template mission ready — add a phone number and activate to test autonomous follow-ups.' }],
        createdAt: now,
      },
    ],
    automations: [
      {
        id: 'auto-morning-brief',
        name: 'Daily Morning Executive Briefing',
        description: 'Sends a crisp WhatsApp digest of chats needing your reply, active missions, and pending approvals every morning.',
        scheduleTimeIst: '09:30',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        type: 'morning_briefing',
        targetPhones: ['919380815125'],
        prompt: 'Compile today’s Needs You chats, Waiting commitments, pending approvals, and active missions.',
        active: true,
      },
      {
        id: 'auto-evening-radar',
        name: 'Evening Commitment & Follow-Up Radar',
        description: 'Flags any promises or unanswered client messages before you wrap up for the day.',
        scheduleTimeIst: '18:30',
        days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
        type: 'commitment_digest',
        targetPhones: ['919380815125'],
        prompt: 'List every commitment made today and anyone still waiting on our reply.',
        active: true,
      },
    ],
    wiki: [
      {
        id: 'wiki-brandmint-overview',
        title: 'BrandMint AI & QuantumWeave AI — Core Offerings',
        category: 'SOP',
        content:
          'BrandMint AI (Bangalore) builds connected business systems: Website Design, AI Ad Creatives & Reels, Targeted Meta Ads (first week funded up to ₹3,000), QWAI Automated Sales OS (one-time setup ₹24,999–₹99,999), and QuantumClaw Executive WhatsApp AI.',
        url: 'https://brandmintai.io/',
        tags: ['brandmint', 'pricing', 'offerings', 'qwai'],
        createdAt: now,
      },
    ],
    enabledSkillIds: [],
    savedSkills: {},
    agentHistory: [],
    updatedAt: now,
  };
}

export function getWorkspace(): ClawWorkspace {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(STATE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8')) as Partial<ClawWorkspace>;
      const base = createInitialWorkspace();
      return {
        ...base,
        ...parsed,
        settings: { ...base.settings, ...(parsed.settings || {}) },
        chats: Array.isArray(parsed.chats) ? parsed.chats : base.chats,
        approvals: Array.isArray(parsed.approvals) ? parsed.approvals : base.approvals,
        missions: Array.isArray(parsed.missions) ? parsed.missions : base.missions,
        automations: Array.isArray(parsed.automations) ? parsed.automations : base.automations,
        wiki: Array.isArray(parsed.wiki) ? parsed.wiki : base.wiki,
        enabledSkillIds: Array.isArray(parsed.enabledSkillIds) ? parsed.enabledSkillIds : [],
        savedSkills: parsed.savedSkills && typeof parsed.savedSkills === 'object' ? parsed.savedSkills : {},
        agentHistory: Array.isArray(parsed.agentHistory) ? parsed.agentHistory.slice(-50) : [],
      };
    }
  } catch {
    // fall through to fresh workspace
  }
  const initial = createInitialWorkspace();
  saveWorkspace(initial);
  return initial;
}

export function saveWorkspace(state: ClawWorkspace): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  state.updatedAt = new Date().toISOString();
  fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}
