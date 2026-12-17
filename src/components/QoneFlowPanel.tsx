'use client';

import React, { useRef, useState } from 'react';
import {
  Check,
  Loader2,
  Mic,
  Monitor,
  Plug,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type { ClawWorkspace, N8nWorkflowSkill, TeamMemberRole } from '@/lib/types';

interface Props {
  workspace: ClawWorkspace | null;
  onRefresh: () => Promise<void>;
  onMutate: (payload: Record<string, unknown>, toastMsg?: string) => Promise<void>;
  onToast: (text: string, tone?: 'success' | 'error' | 'neutral') => void;
}

export default function QoneFlowPanel({ workspace, onRefresh, onMutate, onToast }: Props) {
  const [recordingMode, setRecordingMode] = useState<'idle' | 'mic' | 'call'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [ingesting, setIngesting] = useState(false);
  const [syncingMeet, setSyncingMeet] = useState(false);
  const [clientHint, setClientHint] = useState('');
  const [titleHint, setTitleHint] = useState('');
  const [quickTranscript, setQuickTranscript] = useState('');

  // Team Directory form
  const [teamName, setTeamName] = useState('');
  const [teamRole, setTeamRole] = useState('');
  const [teamPhone, setTeamPhone] = useState('');

  // n8n Workflow form
  const [wfName, setWfName] = useState('');
  const [wfUrl, setWfUrl] = useState('');
  const [wfDesc, setWfDesc] = useState('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamsRef = useRef<MediaStream[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopTracks = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    for (const s of streamsRef.current) {
      s.getTracks().forEach((t) => t.stop());
    }
    streamsRef.current = [];
  };

  const uploadRecordedBlob = async (blob: Blob, source: 'in_person' | 'gmeet' | 'phone_call', fileName: string) => {
    setIngesting(true);
    try {
      const form = new FormData();
      form.append('audio', blob, fileName);
      form.append('source', source);
      if (titleHint.trim()) form.append('title', titleHint.trim());
      if (clientHint.trim()) form.append('clientName', clientHint.trim());
      const res = await fetch('/api/context/ingest', { method: 'POST', body: form });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; entry?: { title?: string } };
      if (!res.ok || !data.ok) {
        onToast(data.error || 'Could not ingest recording', 'error');
      } else {
        onToast(`Captured "${data.entry?.title || 'Meeting'}" & sent Action Card to WhatsApp!`, 'success');
        setTitleHint('');
        setClientHint('');
        await onRefresh();
      }
    } catch {
      onToast('Upload failed — check connection', 'error');
    } finally {
      setIngesting(false);
    }
  };

  const startRecording = async (mode: 'mic' | 'call') => {
    try {
      chunksRef.current = [];
      let finalStream: MediaStream;

      if (mode === 'mic') {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
        streamsRef.current = [mic];
        finalStream = mic;
      } else {
        // Capture GMeet / WhatsApp Web tab audio + local mic mixed cleanly in browser!
        const display = await navigator.mediaDevices.getDisplayMedia({
          video: true,
          audio: true,
        });
        const mic = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
        streamsRef.current = mic ? [display, mic] : [display];

        const audioCtx = new AudioContext();
        const dest = audioCtx.createMediaStreamDestination();
        if (display.getAudioTracks().length > 0) {
          audioCtx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(dest);
        }
        if (mic && mic.getAudioTracks().length > 0) {
          audioCtx.createMediaStreamSource(mic).connect(dest);
        }
        finalStream = dest.stream;
      }

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm';
      const recorder = new MediaRecorder(finalStream, { mimeType });
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stopTracks();
        const blob = new Blob(chunksRef.current, { type: mimeType });
        setRecordingMode('idle');
        setSeconds(0);
        if (blob.size > 1000) {
          await uploadRecordedBlob(
            blob,
            mode === 'call' ? 'gmeet' : 'in_person',
            `qone-flow-${mode}-${Date.now()}.webm`
          );
        }
      };

      recorder.start(1000);
      setRecordingMode(mode);
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
      onToast(
        mode === 'call'
          ? 'Recording call audio (Tab + Mic) — click Stop when done!'
          : 'Recording live mic — click Stop when done!',
        'neutral'
      );
    } catch (err) {
      stopTracks();
      setRecordingMode('idle');
      onToast(
        err instanceof Error ? err.message : 'Microphone or Tab Audio permission denied.',
        'error'
      );
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      stopTracks();
      setRecordingMode('idle');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadRecordedBlob(file, 'phone_call', file.name);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleManualTranscriptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickTranscript.trim()) return;
    setIngesting(true);
    try {
      const res = await fetch('/api/context/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript: quickTranscript.trim(),
          source: 'voice_note',
          title: titleHint.trim() || undefined,
          clientName: clientHint.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setQuickTranscript('');
        setTitleHint('');
        setClientHint('');
        onToast('Meeting context extracted & Action Card sent to WhatsApp!', 'success');
        await onRefresh();
      } else {
        onToast(data.error || 'Could not ingest notes', 'error');
      }
    } finally {
      setIngesting(false);
    }
  };

  const handleSyncGoogleMeet = async () => {
    setSyncingMeet(true);
    try {
      const res = await fetch('/api/agent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'sync meet transcripts' }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; reply?: string };
      onToast(data.reply?.slice(0, 110) || 'Checked Google Drive for Meet transcripts', 'success');
      await onRefresh();
    } finally {
      setSyncingMeet(false);
    }
  };

  const handleAddTeamMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!teamName.trim() || !teamRole.trim()) return;
    const member: TeamMemberRole = {
      id: `team-${Date.now()}`,
      name: teamName.trim(),
      role: teamRole.trim(),
      phone: teamPhone.replace(/\D/g, ''),
      skills: teamRole
        .split(/[,/&]+/)
        .map((s) => s.trim())
        .filter(Boolean),
    };
    await onMutate({ action: 'save_team_member', member }, `Added ${member.name} to Team Directory`);
    setTeamName('');
    setTeamRole('');
    setTeamPhone('');
  };

  const handleAddWorkflow = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wfName.trim() || !wfUrl.trim()) return;
    const workflow: N8nWorkflowSkill = {
      id: `wf-${Date.now()}`,
      name: wfName.trim(),
      webhookUrl: wfUrl.trim(),
      description: wfDesc.trim() || `Triggers ${wfName.trim()} on self-hosted n8n`,
      active: true,
      createdAt: new Date().toISOString(),
    };
    await onMutate({ action: 'save_n8n_workflow', workflow }, `Connected n8n workflow "${workflow.name}"`);
    setWfName('');
    setWfUrl('');
    setWfDesc('');
  };

  const formatTimer = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

  const teamMembers = workspace?.teamDirectory || [];
  const workflows = workspace?.n8nWorkflows || [];

  return (
    <div className="space-y-6">
      {/* QONE FLOW — LIVE WHISPER CONTEXT CAPTURE BAR */}
      <section className="rounded-2xl border border-emerald-200 bg-gradient-to-br from-emerald-50/60 to-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
              Qone Flow • Unified Context Layer
            </div>
            <h2 className="text-base font-semibold text-[#111827] mt-1">
              Capture Any Call or Meeting → Auto-Proposals &amp; Team Delegation
            </h2>
            <p className="text-xs text-[#6B7280] mt-0.5">
              Record In-Person meetings, Google Meet / WhatsApp Calls (Tab + Mic), or upload phone call recordings. Qone transcribes, extracts commitments, and pings you on WhatsApp.
            </p>
          </div>
          <button
            type="button"
            disabled={syncingMeet}
            onClick={handleSyncGoogleMeet}
            className="h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncingMeet ? 'animate-spin' : ''}`} />
            Sync GMeet Docs
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <input
            type="text"
            value={clientHint}
            onChange={(e) => setClientHint(e.target.value)}
            placeholder="Client / Company (optional, e.g. Acme Corp)"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
          />
          <input
            type="text"
            value={titleHint}
            onChange={(e) => setTitleHint(e.target.value)}
            placeholder="Meeting title (optional, e.g. Discovery Call)"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {recordingMode === 'idle' ? (
            <>
              <button
                type="button"
                disabled={ingesting}
                onClick={() => startRecording('mic')}
                className="h-9 px-3.5 rounded-lg bg-[#111827] text-white text-xs font-medium hover:bg-[#1F2937] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Mic className="w-3.5 h-3.5 text-emerald-400" />
                Record In-Person (Mic)
              </button>
              <button
                type="button"
                disabled={ingesting}
                onClick={() => startRecording('call')}
                className="h-9 px-3.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Monitor className="w-3.5 h-3.5" />
                Record GMeet / WA Call (Tab + Mic)
              </button>
              <button
                type="button"
                disabled={ingesting}
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-3.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#111827] hover:bg-[#F8F9FA] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload Call Audio (.mp3/.m4a/.wav)
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="audio/*,.mp3,.m4a,.wav,.ogg,.webm"
                onChange={handleFileUpload}
                className="hidden"
              />
            </>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="h-9 px-4 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 inline-flex items-center gap-2 cursor-pointer animate-pulse"
            >
              <Square className="w-3.5 h-3.5 fill-white" />
              Stop &amp; Transcribe ({recordingMode === 'call' ? 'Call' : 'Mic'} · {formatTimer(seconds)})
            </button>
          )}
          {ingesting && (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Transcribing &amp; extracting commitments…
            </span>
          )}
        </div>

        <form onSubmit={handleManualTranscriptSubmit} className="flex gap-2">
          <input
            type="text"
            value={quickTranscript}
            onChange={(e) => setQuickTranscript(e.target.value)}
            placeholder="Or paste quick meeting notes / Wispr transcript here…"
            className="flex-1 h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#111827]"
          />
          <button
            type="submit"
            disabled={ingesting || !quickTranscript.trim()}
            className="h-9 px-3.5 rounded-lg border border-[#111827] bg-[#111827] text-white text-xs font-medium disabled:opacity-40 cursor-pointer"
          >
            Extract &amp; Save
          </button>
        </form>
      </section>

      {/* TEAM DIRECTORY (SO QONE FLOW KNOWS WHO OWNS EACH SKILL/ROLE) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-3.5 h-3.5 text-[#6B7280]" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              Team Directory (Auto-Delegation Routing)
            </h2>
            <span className="text-xs text-[#9CA3AF]">{teamMembers.length}</span>
          </div>
          <span className="text-[11px] text-[#9CA3AF]">
            Maps meeting roles (Design, Dev, Sales) to exact WhatsApp contacts
          </span>
        </div>

        <form onSubmit={handleAddTeamMember} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input
            type="text"
            value={teamName}
            onChange={(e) => setTeamName(e.target.value)}
            placeholder="Name (e.g. Akarsh Office)"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
            required
          />
          <input
            type="text"
            value={teamRole}
            onChange={(e) => setTeamRole(e.target.value)}
            placeholder="Role / Skills (e.g. Web Dev, Landing Page)"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
            required
          />
          <input
            type="text"
            value={teamPhone}
            onChange={(e) => setTeamPhone(e.target.value)}
            placeholder="WhatsApp Phone (e.g. 919110220012)"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
          />
          <button
            type="submit"
            className="h-9 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Member
          </button>
        </form>

        {teamMembers.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {teamMembers.map((m) => (
              <div
                key={m.id}
                className="rounded-xl border border-[#E5E7EB] bg-white px-3.5 py-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#111827] truncate">{m.name}</div>
                  <div className="text-[11px] text-[#6B7280] truncate">
                    {m.role}
                    {m.phone ? ` · +${m.phone}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onMutate({ action: 'delete_team_member', id: m.id }, `Removed ${m.name}`)
                  }
                  className="text-[#9CA3AF] hover:text-red-600 p-1 cursor-pointer"
                  title="Remove member"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* CONNECTED N8N WORKFLOW SKILLS */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Plug className="w-3.5 h-3.5 text-[#6B7280]" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280]">
              External n8n Workflow Triggers
            </h2>
            <span className="text-xs text-[#9CA3AF]">{workflows.length}</span>
          </div>
          <span className="text-[11px] text-[#9CA3AF]">
            Text Qone: &quot;run workflow &lt;name&gt;&quot;
          </span>
        </div>

        <form onSubmit={handleAddWorkflow} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <input
            type="text"
            value={wfName}
            onChange={(e) => setWfName(e.target.value)}
            placeholder="Workflow name (e.g. Lead Scraper)"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
            required
          />
          <input
            type="url"
            value={wfUrl}
            onChange={(e) => setWfUrl(e.target.value)}
            placeholder="https://n8n.../webhook/..."
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
            required
          />
          <input
            type="text"
            value={wfDesc}
            onChange={(e) => setWfDesc(e.target.value)}
            placeholder="What it does (optional)"
            className="h-9 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs"
          />
          <button
            type="submit"
            className="h-9 px-3 rounded-lg bg-[#111827] text-white text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Connect n8n
          </button>
        </form>

        {workflows.length > 0 && (
          <div className="space-y-2">
            {workflows.map((wf) => (
              <div
                key={wf.id}
                className="rounded-xl border border-[#E5E7EB] bg-white px-4 py-2.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    {wf.name}
                  </div>
                  <div className="text-[11px] text-[#6B7280] truncate">{wf.webhookUrl}</div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onMutate({ action: 'delete_n8n_workflow', id: wf.id }, `Removed ${wf.name}`)
                  }
                  className="text-[#9CA3AF] hover:text-red-600 p-1 cursor-pointer"
                  title="Remove workflow"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
