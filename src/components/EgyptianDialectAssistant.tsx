import {
  CheckCircle2,
  Loader2,
  MessageSquareText,
  Mic,
  Send,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  interactEgyptianArabicApi,
  synthesizeVoiceTtsApi,
  transcribeScribeAudioApi,
} from '../services/apiClient.ts';
import type {
  AiProviderPreference,
  ClinicalIntakeData,
  ClinicianRole,
  EncounterState,
  UiLanguage,
} from '../types/clinical.ts';

interface InteractionTurn {
  id: string;
  userText: string;
  replyAr: string;
  replyEn: string;
  didUpdateChart: boolean;
  updateSummary: string;
}

interface EgyptianDialectAssistantProps {
  lang: UiLanguage;
  role: ClinicianRole;
  encounter: EncounterState;
  preferredProvider: AiProviderPreference;
  onApplyIntakePatch: (patch: Partial<ClinicalIntakeData>, appendRawNote?: string) => void;
}

const QUICK_PROMPTS = [
  {
    ar: 'لخصلي الحالة بالمصري',
    en: 'Summarize case (EGY)',
    text: 'لخصلي الحالة السريرية دي باختصار بالعامية المصرية.',
  },
  {
    ar: 'إيه الأدوية والتعارضات؟',
    en: 'Meds & interactions?',
    text: 'راجع الأدوية المكتوبة، وقولي هل في أي تعارضات أو تحذيرات مهمة أو حساسية؟',
  },
  {
    ar: 'إيه اللي ناقص في التوثيق؟',
    en: 'Missing details?',
    text: 'إيه البيانات أو التفاصيل السريرية اللي لسه ناقصة في التوثيق قبل ما أقفل الحالة؟',
  },
  {
    ar: 'سجّل الضغط ١٣٠/٨٠',
    en: 'Log BP 130/80',
    text: 'سجّل في العلامات الحيوية إن ضغط الدم ١٣٠/٨٠ والنبض ٨٠.',
  },
];

export function EgyptianDialectAssistant({
  lang,
  role,
  encounter,
  preferredProvider,
  onApplyIntakePatch,
}: EgyptianDialectAssistantProps) {
  const [input, setInput] = useState('');
  const [turns, setTurns] = useState<InteractionTurn[]>([]);
  const [sending, setSending] = useState(false);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [transcribingVoice, setTranscribingVoice] = useState(false);
  const [playingTurnId, setPlayingTurnId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
      }
    };
  }, []);

  const handleSubmit = async (messageOverride?: string) => {
    const text = (messageOverride ?? input).trim();
    if (!text || sending) return;
    setErrorMsg('');
    setSending(true);
    try {
      const res = await interactEgyptianArabicApi({
        message: text,
        encounter,
        preferredProvider,
        role,
        clinicianName: encounter.intake.clinicianName,
      });

      const rawPatch = res.intakePatch || {};
      const patch: Partial<ClinicalIntakeData> = {};
      if (rawPatch.patientName?.trim()) patch.patientName = rawPatch.patientName.trim();
      if (rawPatch.patientId?.trim()) patch.patientId = rawPatch.patientId.trim();
      if (rawPatch.patientEmail?.trim()) patch.patientEmail = rawPatch.patientEmail.trim();
      if (rawPatch.ageOrDob?.trim()) patch.ageOrDob = rawPatch.ageOrDob.trim();
      if (rawPatch.sex?.trim()) patch.sex = rawPatch.sex.trim();
      if (rawPatch.encounterDate?.trim()) patch.encounterDate = rawPatch.encounterDate.trim();
      if (rawPatch.clinicianName?.trim()) patch.clinicianName = rawPatch.clinicianName.trim();
      if (rawPatch.chiefComplaint?.trim()) {
        patch.chiefComplaint = rawPatch.chiefComplaint.trim();
      }
      if (rawPatch.vitalsText?.trim()) {
        patch.vitalsText = rawPatch.vitalsText.trim();
      }
      if (rawPatch.allergiesText?.trim()) {
        patch.allergiesText = rawPatch.allergiesText.trim();
      }
      if (rawPatch.medicationHistoryText?.trim()) {
        patch.medicationHistoryText = rawPatch.medicationHistoryText.trim();
      }
      if (rawPatch.labResultsText?.trim()) {
        patch.labResultsText = rawPatch.labResultsText.trim();
      }
      if (rawPatch.clinicalObservations?.trim()) {
        patch.clinicalObservations = rawPatch.clinicalObservations.trim();
      }
      const appendRawNote = rawPatch.appendRawNote?.trim() || undefined;
      const hasUpdates = Object.keys(patch).length > 0 || Boolean(appendRawNote);

      if (res.didUpdateChart || hasUpdates) {
        onApplyIntakePatch(patch, appendRawNote);
      }

      const newTurn: InteractionTurn = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        userText: text,
        replyAr: res.replyAr,
        replyEn: res.replyEn,
        didUpdateChart: Boolean(res.didUpdateChart || hasUpdates),
        updateSummary: lang === 'ar' ? res.updateSummaryAr : res.updateSummaryEn,
      };
      setTurns((prev) => [newTurn, ...prev].slice(0, 8));
      if (!messageOverride) setInput('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to process Egyptian Arabic request.'
      );
    } finally {
      setSending(false);
    }
  };

  const handleToggleVoiceCommand = async () => {
    if (recordingVoice) {
      recorderRef.current?.stop();
      return;
    }

    setErrorMsg('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(
        lang === 'ar'
          ? 'المايكروفون غير مدعوم في هذا المتصفح.'
          : 'Microphone recording is not supported in this browser.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        const recordedMime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: recordedMime });
        chunksRef.current = [];
        for (const t of stream.getTracks()) t.stop();
        streamRef.current = null;
        setRecordingVoice(false);

        if (blob.size === 0) return;
        setTranscribingVoice(true);
        try {
          const ext = recordedMime.includes('mp4') ? 'm4a' : 'webm';
          const transcribed = await transcribeScribeAudioApi({
            audioBlob: blob,
            filename: `egyptian-command.${ext}`,
            mode: 'dictation',
            dialect: 'ar_eg',
            engine: 'groq',
            encounterId: encounter.encounterId,
            role,
            clinicianName: encounter.intake.clinicianName,
          });
          setTranscribingVoice(false);
          const transcriptText = (transcribed.rawTranscript || '').trim();
          if (transcriptText) {
            setInput(transcriptText);
            await handleSubmit(transcriptText);
          }
        } catch (err) {
          setTranscribingVoice(false);
          setErrorMsg(err instanceof Error ? err.message : 'Voice transcription failed.');
        }
      };

      recorderRef.current = recorder;
      recorder.start(400);
      setRecordingVoice(true);
    } catch {
      setRecordingVoice(false);
      setErrorMsg(
        lang === 'ar'
          ? 'تعذر الوصول إلى المايكروفون.'
          : 'Unable to access microphone.'
      );
    }
  };

  const handlePlayReplyTts = async (turn: InteractionTurn) => {
    if (playingTurnId === turn.id) {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      setPlayingTurnId(null);
      return;
    }

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setPlayingTurnId(null);

    setErrorMsg('');
    setLoadingTtsId(turn.id);
    try {
      const tts = await synthesizeVoiceTtsApi({
        text: turn.replyAr,
        preferredProvider,
        encounterId: encounter.encounterId,
        role,
        clinicianName: encounter.intake.clinicianName,
      });

      if (tts.fallbackBrowserSpeech || !tts.audioBase64) {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
          const utterance = new SpeechSynthesisUtterance(turn.replyAr);
          utterance.lang = 'ar-EG';
          const voices = window.speechSynthesis.getVoices();
          const arVoice =
            voices.find((v) => /ar-EG/i.test(v.lang)) ||
            voices.find((v) => /^ar/i.test(v.lang));
          if (arVoice) utterance.voice = arVoice;
          utterance.onend = () => setPlayingTurnId(null);
          utterance.onerror = () => setPlayingTurnId(null);
          setPlayingTurnId(turn.id);
          window.speechSynthesis.speak(utterance);
          return;
        }
        throw new Error('Speech synthesis is unavailable in this browser.');
      }

      const audio = new Audio(`data:${tts.mimeType};base64,${tts.audioBase64}`);
      audioRef.current = audio;
      setPlayingTurnId(turn.id);
      audio.onended = () => {
        setPlayingTurnId(null);
        audioRef.current = null;
      };
      audio.onerror = () => {
        setPlayingTurnId(null);
        audioRef.current = null;
      };
      await audio.play();
    } catch (err) {
      setPlayingTurnId(null);
      setErrorMsg(err instanceof Error ? err.message : 'Voice playback failed.');
    } finally {
      setLoadingTtsId(null);
    }
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-[#0D9488]/22 bg-white shadow-[0_1px_2px_rgba(15,39,68,0.03),0_10px_24px_-14px_rgba(13,148,136,0.12)]">
      {/* Compact AI Copilot Bar Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0D9488]/12 bg-[#F0FDFA]/55 px-5 py-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#0D9488] text-white shadow-2xs">
            <MessageSquareText className="h-3.5 w-3.5" />
          </div>
          <h2 className="text-sm font-bold tracking-tight text-[#0F2744]">
            {lang === 'ar'
              ? 'التفاعل الذكي بالعامية المصرية (اسأل أو حدّث السجل بالصوت أو الكتابة)'
              : 'Egyptian Arabic Clinical Copilot (Ask or Update Chart via Voice / Text)'}
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q.en}
              type="button"
              disabled={sending || recordingVoice || transcribingVoice}
              onClick={() => void handleSubmit(q.text)}
              className="rounded-md border border-[#0F2744]/12 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F2744] transition-all duration-150 hover:border-[#0D9488]/50 hover:bg-[#F0FDFA] hover:text-[#0F766E] active:scale-[0.99] disabled:opacity-55 cursor-pointer"
            >
              {lang === 'ar' ? q.ar : q.en}
            </button>
          ))}
        </div>
      </div>

      {/* Command Bar Body */}
      <div className="px-5 py-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            dir="auto"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSubmit();
            }}
            placeholder={
              lang === 'ar'
                ? 'اكتب أو اتكلم بالمصري: مثال «سجلي اسم العيان أحمد ورقم الهوية 123 وعنده 55 سنة» أو «لخصلي الحالة»...'
                : 'Ask or command in Egyptian Arabic (e.g. "سجلي اسم العيان احمد، رقم الهوية 123، عنده 55 سنة")...'
            }
            className="clinical-input flex-1 min-w-[240px] rounded-lg px-3.5 py-2 text-[13px] placeholder:text-[#94A3B8]"
          />

          <button
            type="button"
            disabled={sending || transcribingVoice}
            onClick={() => void handleToggleVoiceCommand()}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer active:scale-[0.99] disabled:opacity-55 ${
              recordingVoice
                ? 'bg-[#DC2626] text-white shadow-xs hover:bg-[#B91C1C]'
                : 'border border-[#0F2744]/15 bg-white text-[#0F2744] hover:border-[#0D9488]/45 hover:bg-[#F0FDFA]/60 hover:text-[#0F766E]'
            }`}
          >
            {transcribingVoice ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : recordingVoice ? (
              <Square className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Mic className="h-3.5 w-3.5 text-[#0D9488]" />
            )}
            <span>
              {transcribingVoice
                ? lang === 'ar'
                  ? 'جاري التفريغ...'
                  : 'Transcribing...'
                : recordingVoice
                  ? lang === 'ar'
                    ? 'إيقاف وإرسال'
                    : 'Stop & Send'
                  : lang === 'ar'
                    ? 'أمر صوتي بالمصري'
                    : 'Speak EGY'}
            </span>
          </button>

          <button
            type="button"
            disabled={sending || transcribingVoice || !input.trim()}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-all duration-150 hover:bg-[#0F766E] active:scale-[0.99] disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            <span>{lang === 'ar' ? 'إرسال' : 'Send'}</span>
          </button>
        </div>

        {errorMsg && (
          <p className="text-xs font-medium text-[#DC2626]" dir="auto">
            {errorMsg}
          </p>
        )}

        {turns.length > 0 && (
          <div className="max-h-60 space-y-2 overflow-y-auto border-t border-[#0F2744]/8 pt-3">
            {turns.map((turn) => (
              <div
                key={turn.id}
                className="rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] p-3 text-xs space-y-1.5 transition-colors hover:border-[#0D9488]/25"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-[#0F2744]" dir="auto">
                    {turn.userText}
                  </p>
                  <div className="flex items-center gap-2.5 shrink-0">
                    {turn.didUpdateChart && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#059669]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>{lang === 'ar' ? 'تم تحديث السجل' : 'Chart Updated'}</span>
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={loadingTtsId === turn.id}
                      onClick={() => void handlePlayReplyTts(turn)}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#0F2744]/14 bg-white px-2 py-1 text-[11px] font-semibold text-[#0F2744] transition-colors hover:border-[#0D9488]/45 hover:text-[#0F766E] cursor-pointer disabled:opacity-55"
                    >
                      {loadingTtsId === turn.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : playingTurnId === turn.id ? (
                        <VolumeX className="h-3 w-3 text-[#DC2626]" />
                      ) : (
                        <Volume2 className="h-3 w-3 text-[#0D9488]" />
                      )}
                      <span>
                        {playingTurnId === turn.id
                          ? lang === 'ar'
                            ? 'إيقاف الصوت'
                            : 'Stop'
                          : lang === 'ar'
                            ? 'اسمع بالمصري'
                            : 'Listen (EGY)'}
                      </span>
                    </button>
                  </div>
                </div>

                <p className="leading-relaxed text-[#0F2744]" dir="rtl">
                  {turn.replyAr}
                </p>

                {lang === 'en' && turn.replyEn && (
                  <p className="text-[11px] leading-relaxed text-[#52657D]" dir="ltr">
                    {turn.replyEn}
                  </p>
                )}

                {turn.didUpdateChart && turn.updateSummary && (
                  <p className="text-[11px] font-medium text-[#059669]" dir="auto">
                    {turn.updateSummary}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
