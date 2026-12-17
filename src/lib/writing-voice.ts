import { ClawWorkspace } from './types';

/**
 * Analyzes the owner's own sent WhatsApp messages to derive a concise
 * "Writing Voice" style guide so Qone's drafts sound authentically like the owner.
 */
export function buildOwnerWritingVoice(state: ClawWorkspace): string {
  const sentDirect: string[] = [];
  const sentGroup: string[] = [];

  for (const chat of state.chats || []) {
    if (chat.permission === 'blocked' || chat.archived) continue;
    if (chat.name.toLowerCase().includes('(you)')) continue;
    for (const m of chat.messages || []) {
      if (m.direction !== 'outbound') continue;
      const body = (m.body || '').trim();
      if (!body || body.length < 3 || body.startsWith('http') || body.startsWith('[')) continue;
      if (chat.isGroup) sentGroup.push(body);
      else sentDirect.push(body);
    }
  }

  const allSent = [...sentDirect, ...sentGroup].slice(-120);
  if (allSent.length < 5) {
    return 'Short, direct, polite, natural WhatsApp tone (1-2 sentences, no robotic filler).';
  }

  const avgLen = Math.round(allSent.reduce((acc, s) => acc + s.length, 0) / allSent.length);
  const emojiCount = allSent.filter((s) => /[\u{1F300}-\u{1FAFF}]/u.test(s)).length;
  const emojiRate = Math.round((emojiCount / allSent.length) * 100);
  const lowercaseStartCount = allSent.filter((s) => /^[a-z]/.test(s)).length;
  const lowercaseRate = Math.round((lowercaseStartCount / allSent.length) * 100);
  const usesHi = allSent.some((s) => /^(hi|hey|hello)\b/i.test(s));
  const usesSirBro = allSent.some((s) => /\b(sir|bro|anna|mama|ji)\b/i.test(s));

  const lengthStyle =
    avgLen <= 35
      ? 'Very crisp & concise (under 10 words when possible)'
      : avgLen <= 85
        ? 'Short, punchy 1-2 sentence messages'
        : 'Clear, structured 2-3 sentence messages';

  const emojiStyle =
    emojiRate >= 25
      ? 'Uses emojis occasionally for warmth'
      : emojiRate >= 8
        ? 'Uses emojis sparingly'
        : 'Rarely uses emojis — keep text clean';

  const capStyle =
    lowercaseRate >= 55
      ? 'Casual capitalization (often starts lowercase)'
      : 'Standard sentence capitalization';

  const samples = sentDirect
    .filter((s) => s.length >= 10 && s.length <= 120)
    .slice(-5)
    .map((s) => `"${s.replace(/\s+/g, ' ')}"`)
    .join(', ');

  return [
    `Length: ${lengthStyle} (avg ${avgLen} chars).`,
    `Style: ${capStyle}. ${emojiStyle}.`,
    usesHi ? 'Comfortable with friendly greetings ("Hi <Name>").' : 'Often jumps straight to the point.',
    usesSirBro ? 'Sometimes uses warm Indian-English address (bro/sir) in casual chats.' : '',
    samples ? `Recent authentic examples: ${samples}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
