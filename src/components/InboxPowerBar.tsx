'use client';

import React, { useMemo, useState } from 'react';
import {
  Archive,
  Bell,
  BellOff,
  Bot,
  Loader2,
  Reply,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import type { ClawChat } from '@/lib/types';

export interface InboxPowerBarProps {
  showArchived: boolean;
  onToggleArchived: () => void;
  archivedCount: number;
  filteredPromosCount: number;
  selectedChat: ClawChat | null;
  sendAsAssistant: boolean;
  onToggleSendAsAssistant: () => void;
  onIgnoreSelectedChat: (chatId: string, currentlyIgnored: boolean) => Promise<void>;
  onQuickActionPrompt: (prompt: string) => void;
}

export function InboxPowerBar({
  showArchived,
  onToggleArchived,
  archivedCount,
  filteredPromosCount,
  selectedChat,
  sendAsAssistant,
  onToggleSendAsAssistant,
  onIgnoreSelectedChat,
  onQuickActionPrompt,
}: InboxPowerBarProps) {
  const [ignoringBusy, setIgnoringBusy] = useState<boolean>(false);

  const isSelectedIgnored = Boolean(
    selectedChat &&
      (selectedChat.permission === 'blocked' ||
        (selectedChat.permission === 'read_only' && selectedChat.taskDone))
  );

  const latestInboundSnippet = useMemo(() => {
    if (!selectedChat?.messages?.length) return '';
    const latestInbound = [...selectedChat.messages]
      .reverse()
      .find((m) => m.direction === 'inbound' && m.body?.trim());
    if (!latestInbound?.body) return '';
    return latestInbound.body.replace(/\s+/g, ' ').trim().slice(0, 90);
  }, [selectedChat]);

  const handleToggleIgnore = async () => {
    if (!selectedChat || ignoringBusy) return;
    setIgnoringBusy(true);
    try {
      await onIgnoreSelectedChat(selectedChat.id, Boolean(isSelectedIgnored));
    } finally {
      setIgnoringBusy(false);
    }
  };

  const handleQuoteReply = () => {
    if (!selectedChat) return;
    if (latestInboundSnippet) {
      onQuickActionPrompt(
        `Quote-reply to ${selectedChat.name}'s latest message ("${latestInboundSnippet}") and draft a concise response${
          sendAsAssistant ? ' signed as Qone, assistant' : ''
        } for my approval.`
      );
    } else {
      onQuickActionPrompt(
        `Quote-reply to the latest inbound message from ${selectedChat.name} and draft a concise response${
          sendAsAssistant ? ' signed as Qone, assistant' : ''
        } for my approval.`
      );
    }
  };

  return (
    <div
      role="toolbar"
      aria-label="Inbox controls"
      className="w-full max-w-full min-w-0 shrink-0 bg-[#FAFAFA] border-b border-[#E5E7EB] px-3 sm:px-4 py-2 flex items-center md:justify-between gap-1.5 sm:gap-2 overflow-x-auto flex-nowrap md:flex-wrap"
    >
      {/* Left Cluster: Promo Shield + Opt-In Archived Toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span
          title="Promotional & automated broadcast bots (e.g. JioMart, Bajaj, Star Health) are automatically filtered out of your active inbox."
          className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full text-[11px] font-medium border whitespace-nowrap shrink-0 ${
            filteredPromosCount > 0
              ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
              : 'bg-white border-[#E5E7EB] text-[#6B7280]'
          }`}
        >
          {filteredPromosCount > 0 ? (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
          ) : (
            <Shield className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
          )}
          <span>
            {filteredPromosCount > 0
              ? `${filteredPromosCount} promo ${filteredPromosCount === 1 ? 'bot' : 'bots'} hidden`
              : 'Promo shield active'}
          </span>
        </span>

        <button
          type="button"
          aria-pressed={showArchived}
          onClick={onToggleArchived}
          title={
            showArchived
              ? 'Hide archived chats'
              : 'Archived chats stay hidden by default — click to view'
          }
          className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
            showArchived
              ? 'bg-[#111827] border-[#111827] text-white'
              : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:text-[#111827] hover:bg-[#F4F4F6]'
          }`}
        >
          <Archive className="w-3.5 h-3.5 shrink-0" />
          <span>Archived ({archivedCount})</span>
        </button>
      </div>

      {/* Right Cluster: Selected Thread Power Actions */}
      {selectedChat && (
        <div className="flex items-center gap-1.5 shrink-0 border-l border-[#E5E7EB] pl-1.5 md:border-l-0 md:pl-0">
          <button
            type="button"
            aria-pressed={sendAsAssistant}
            onClick={onToggleSendAsAssistant}
            title={
              sendAsAssistant
                ? 'Active: outgoing AI drafts sign as "Qone, Naveen\'s assistant"'
                : 'Off: outgoing AI drafts write in first-person voice'
            }
            className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              sendAsAssistant
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:text-[#111827] hover:bg-[#F4F4F6]'
            }`}
          >
            <Bot
              className={`w-3.5 h-3.5 shrink-0 ${
                sendAsAssistant ? 'text-emerald-600' : 'text-[#6B7280]'
              }`}
            />
            <span>Send as Assistant</span>
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                sendAsAssistant ? 'bg-emerald-500' : 'bg-[#D1D5DB]'
              }`}
            />
          </button>

          <button
            type="button"
            onClick={handleQuoteReply}
            title={`Draft a quote-reply to ${selectedChat.name}'s latest message`}
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[11px] font-medium text-[#111827] hover:bg-[#F4F4F6] whitespace-nowrap shrink-0 cursor-pointer transition-colors"
          >
            <Reply className="w-3.5 h-3.5 text-[#6B7280] shrink-0" />
            <span>Quote-Reply</span>
          </button>

          <button
            type="button"
            disabled={ignoringBusy}
            onClick={() => void handleToggleIgnore()}
            title={
              isSelectedIgnored
                ? 'Unsilence this thread so Qone monitors it again'
                : 'Silence (/ignore) this thread to mute triage & proactive alerts'
            }
            className={`inline-flex items-center gap-1.5 h-7 px-2.5 rounded-lg border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 transition-colors ${
              isSelectedIgnored
                ? 'bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100'
                : 'bg-white border-[#E5E7EB] text-[#4B5563] hover:text-red-700 hover:border-red-200 hover:bg-red-50/40'
            }`}
          >
            {ignoringBusy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : isSelectedIgnored ? (
              <Bell className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <BellOff className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{isSelectedIgnored ? 'Unsilence' : 'Silence'}</span>
          </button>
        </div>
      )}
    </div>
  );
}

export default InboxPowerBar;
