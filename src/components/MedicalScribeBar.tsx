import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  FileAudio,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { getUiCopy } from '../i18n/translations.ts';
import type {
  ScribeDialect,
  ScribeMetadata,
  ScribeRecordingMode,
  UiLanguage,
} from '../types/clinical.ts';

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const BAR_COUNT = 12;

interface MedicalScribeBarProps {
  lang: UiLanguage;
  scribe: ScribeMetadata;
  transcribeConfigured: boolean;
  transcribing: boolean;
  structuring: boolean;
  scribeError: string;
  onUpdateScribe: (patch: Partial<ScribeMetadata>) => void;
  onTranscribeAndStructure: (audioBlob: Blob, filename: string) => void;
  onRestructureTranscript: () => void;
}

function formatTimer(totalSeconds: number): string {
  const mins = Math.floor(Math.max(0, totalSeconds) / 60);
  const secs = Math.floor(Math.max(0, totalSeconds) % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return '';
}

function extensionForMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('mp4')) return 'm4a';
  if (lower.includes('ogg')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  return 'webm';
}

export function MedicalScribeBar({
  lang,
  scribe,
  transcribeConfigured,
  transcribing,
  structuring,
  scribeError,
  onUpdateScribe,
  onTranscribeAndStructure,
  onRestructureTranscript,
}: MedicalScribeBarProps) {
  const t = getUiCopy(lang);
  const activeDialect: ScribeDialect = scribe?.dialect || 'ar_eg';
  const activeMode: ScribeRecordingMode = scribe?.mode || 'ambient_dialogue';
  const rawTranscriptText = scribe?.rawTranscript || '';
  const safeSegments = Array.isArray(scribe?.segments) ? scribe.segments : [];
  const safeRedFlags = Array.isArray(scribe?.redFlags) ? scribe.redFlags : [];

  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused'>('idle');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BAR_COUNT).fill(0.12));
  const [localError, setLocalError] = useState('');
  const [showCriteria, setShowCriteria] = useState(false);
  const [showSegments, setShowSegments] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number | null>(null);
  const discardOnStopRef = useRef(false);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const stopMeterAndTracks = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setLevels(Array(BAR_COUNT).fill(0.12));
  };

  useEffect(() => {
    return () => {
      discardOnStopRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore teardown error
        }
      }
      stopMeterAndTracks();
    };
  }, []);

  const startLevelMeter = (stream: MediaStream) => {
    try {
      const AudioContextCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioContextCtor) return;
      const ctx = new AudioContextCtor();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getByteFrequencyData(data);
        const nextBars: number[] = [];
        const step = Math.max(1, Math.floor(data.length / BAR_COUNT));
        for (let i = 0; i < BAR_COUNT; i++) {
          const val = data[Math.min(data.length - 1, i * step)] / 255;
          nextBars.push(Math.max(0.12, Math.min(1, val)));
        }
        setLevels(nextBars);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    } catch {
      // AudioContext visual meter is optional
    }
  };

  const handleStartRecording = async () => {
    setLocalError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setLocalError(
        lang === 'ar'
          ? 'المتصفح لا يدعم تسجيل المايكروفون. يمكنك رفع ملف صوتي بدلاً من ذلك.'
          : 'Microphone recording is not supported in this browser. You can upload an audio file instead.'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      discardOnStopRef.current = false;

      const mimeType = pickSupportedRecorderMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const shouldDiscard = discardOnStopRef.current;
        const recordedMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: recordedMime });
        chunksRef.current = [];
        stopMeterAndTracks();
        setRecordingState('idle');
        setElapsedSeconds(0);

        if (shouldDiscard) {
          return;
        }
        if (blob.size === 0) {
          setLocalError(
            lang === 'ar'
              ? 'التسجيل فارغ. يرجى التحقق من المايكروفون والمحاولة مرة أخرى.'
              : 'Recorded audio was empty. Please check your microphone and try again.'
          );
          return;
        }
        if (blob.size > MAX_AUDIO_BYTES) {
          setLocalError(
            lang === 'ar'
              ? 'حجم التسجيل يتجاوز الحد الأقصى 25 ميجابايت.'
              : 'Recorded audio exceeds the 25 MB upload limit.'
          );
          return;
        }
        const ext = extensionForMime(recordedMime);
        onTranscribeAndStructure(blob, `encounter-recording.${ext}`);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(500);
      setElapsedSeconds(0);
      setRecordingState('recording');
      startLevelMeter(stream);

      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      stopMeterAndTracks();
      setRecordingState('idle');
      const msg =
        err instanceof Error && /permission|denied|notallowed/i.test(err.message + err.name)
          ? lang === 'ar'
            ? 'تم رفض إذن المايكروفون. اسمح بالوصول للمايكروفون من إعدادات المتصفح أو ارفع ملفاً صوتياً.'
            : 'Microphone permission was denied. Allow microphone access in browser settings or upload an audio file.'
          : err instanceof Error
            ? err.message
            : 'Unable to access microphone.';
      setLocalError(msg);
    }
  };

  const handleTogglePause = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder) return;
    if (recordingState === 'recording' && recorder.state === 'recording') {
      recorder.pause();
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      setRecordingState('paused');
    } else if (recordingState === 'paused' && recorder.state === 'paused') {
      recorder.resume();
      timerRef.current = window.setInterval(() => {
        setElapsedSeconds((prev) => prev + 1);
      }, 1000);
      setRecordingState('recording');
    }
  };

  const handleStopAndTranscribe = () => {
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') return;
    discardOnStopRef.current = false;
    recorder.stop();
  };

  const handleDiscardRecording = () => {
    const recorder = mediaRecorderRef.current;
    discardOnStopRef.current = true;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      stopMeterAndTracks();
      setRecordingState('idle');
      setElapsedSeconds(0);
    }
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError('');

    if (file.size > MAX_AUDIO_BYTES) {
      setLocalError(
        lang === 'ar'
          ? 'الملف الصوتي يتجاوز الحد الأقصى 25 ميجابايت لـ Groq Whisper Large v3.'
          : 'Selected audio file exceeds the 25 MB limit for Groq Whisper Large v3.'
      );
      return;
    }
    onTranscribeAndStructure(file, file.name);
  };

  const busy = transcribing || structuring;
  const combinedError = localError || scribeError;
  const hasTranscript = Boolean(rawTranscriptText.trim());

  const modeLabel = (m: ScribeRecordingMode) =>
    m === 'ambient_dialogue' ? t.scribeAmbientMode : t.scribeDictationMode;

  return (
    <div className="space-y-3 rounded-xl border border-[#0F2744]/10 bg-[#F8FAFC] p-3.5">
      {/* Header Row: Title + Dialect + Segmented Mode Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-bold text-[#0F2744]">
          <Mic className="h-3.5 w-3.5 text-[#0D9488]" />
          <span>{t.scribeTitle}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={lang === 'ar' ? 'لهجة الحديث' : 'Speech Dialect'}
            disabled={recordingState !== 'idle' || busy}
            value={activeDialect}
            onChange={(e) => onUpdateScribe({ dialect: e.target.value as ScribeDialect })}
            className="clinical-input rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-60 cursor-pointer"
          >
            <option value="ar_eg">
              {lang === 'ar' ? 'مصري (العامية المصرية)' : 'Egyptian Arabic (ar-EG)'}
            </option>
            <option value="auto_eg_en">
              {lang === 'ar' ? 'تلقائي (مصري + إنجليزي)' : 'Auto (EGY AR + EN)'}
            </option>
            <option value="en">{lang === 'ar' ? 'إنجليزي فقط' : 'English Only'}</option>
          </select>

          <div
            role="group"
            aria-label="Scribe Recording Mode"
            className="inline-flex items-center gap-0.5 rounded-lg border border-[#0F2744]/10 bg-[#E2E8F0]/55 p-0.5"
          >
            {(['ambient_dialogue', 'dictation'] as const).map((modeOpt) => {
              const active = activeMode === modeOpt;
              return (
                <button
                  key={modeOpt}
                  type="button"
                  disabled={recordingState !== 'idle' || busy}
                  onClick={() => onUpdateScribe({ mode: modeOpt })}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                    active
                      ? 'bg-white text-[#0F2744] shadow-2xs'
                      : 'text-[#52657D] hover:text-[#0F2744]'
                  }`}
                >
                  {modeLabel(modeOpt)}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Primary Action Strip: Mic Controls + Upload + Criteria Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {recordingState === 'idle' ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStartRecording()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0D9488] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-all duration-150 hover:bg-[#0F766E] active:scale-[0.99] disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Mic className="h-3.5 w-3.5" />
                <span>{t.scribeRecordBtn}</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F2744]/15 bg-white px-3 py-1.5 text-xs font-semibold text-[#0F2744] transition-all duration-150 hover:border-[#0D9488]/45 hover:bg-[#F0FDFA]/40 active:scale-[0.99] disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileAudio className="h-3.5 w-3.5 text-[#0D9488]" />
                <span>{t.scribeUploadBtn}</span>
              </button>

              <input
                ref={uploadInputRef}
                type="file"
                accept="audio/*,.webm,.wav,.mp3,.m4a,.mp4,.ogg,.flac"
                onChange={handleFileUpload}
                className="hidden"
              />
            </>
          ) : (
            <>
              {/* Live Audio Level Bars + Tabular Elapsed Timer */}
              <div
                className="inline-flex items-center gap-2.5 rounded-lg border border-[#DC2626]/25 bg-[#FEF2F2] px-3 py-1.5"
                dir="ltr"
              >
                <div className="flex h-4 items-end gap-0.5" aria-hidden="true">
                  {levels.map((lvl, idx) => (
                    <span
                      key={idx}
                      style={{
                        transform: `scaleY(${recordingState === 'paused' ? 0.18 : lvl})`,
                      }}
                      className="h-4 w-1 origin-bottom rounded-xs bg-[#DC2626] transition-transform duration-75"
                    />
                  ))}
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-[#DC2626]">
                  {formatTimer(elapsedSeconds)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleTogglePause}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#0F2744]/15 bg-white px-2.5 py-1.5 text-xs font-semibold text-[#0F2744] transition-colors hover:bg-[#F1F5F9] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {recordingState === 'paused' ? (
                  <>
                    <Play className="h-3.5 w-3.5 text-[#059669]" />
                    <span>{t.scribeResumeBtn}</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5 text-[#0D9488]" />
                    <span>{t.scribePauseBtn}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleStopAndTranscribe}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#DC2626] px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#B91C1C] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                <span>{t.scribeStopBtn}</span>
              </button>

              <button
                type="button"
                onClick={handleDiscardRecording}
                title={t.scribeDiscardBtn}
                className="inline-flex items-center gap-1 rounded-lg border border-[#0F2744]/15 bg-white px-2.5 py-1.5 text-xs font-medium text-[#52657D] transition-colors hover:border-[#DC2626]/35 hover:text-[#DC2626] whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t.scribeDiscardBtn}</span>
              </button>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => setShowCriteria((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0F766E] hover:text-[#0D9488] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>{t.scribeCriteriaToggle}</span>
          {showCriteria ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      {/* Missing transcription provider non-blocking guidance */}
      {!transcribeConfigured && (
        <div className="flex items-start gap-2 rounded-lg border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] text-[#92400E]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309]" />
          <span>{t.scribeSecretMissingNote}</span>
        </div>
      )}

      {/* Collapsible Structured Criteria Drawer */}
      {showCriteria && (
        <div className="space-y-2 rounded-lg border border-[#0F2744]/10 bg-white p-3 text-xs">
          <p className="text-[11px] font-semibold text-[#0F2744]">{t.scribeCriteriaHint}</p>
          <p className="text-[11px] text-[#52657D] leading-relaxed">
            {lang === 'ar'
              ? '١) S: الشكوى وتاريخ المرض والحساسية · ٢) O: العلامات الحيوية والفحص (اختياري عند عدم الإجراء) · ٣) A: التقييم والتشخيصات · ٤) P: الخطة والمتابعة · ٥) الأدوية للتحقق عبر OpenFDA · ٦) علامات الخطر العاجلة.'
              : '1) S: Subjective/HPI/Allergies · 2) O: Objective/Exam (optional if unperformed) · 3) A: Assessment/Diagnoses · 4) P: Plan/Follow-Up · 5) Medications for OpenFDA Brand-to-INN · 6) Urgent Red Flags.'}
          </p>
          <textarea
            rows={2}
            dir="auto"
            value={scribe?.customCriteriaNotes || ''}
            onChange={(e) => onUpdateScribe({ customCriteriaNotes: e.target.value })}
            placeholder={
              lang === 'ar'
                ? 'أضف معايير أو تعليمات إضافية مخصصة (اختياري)...'
                : 'Optional extra structuring rules (e.g., emphasize cardiac risk factors or Arabic summary bullets)...'
            }
            className="clinical-input w-full rounded-lg px-3 py-2 text-xs placeholder:text-[#94A3B8]"
          />
        </div>
      )}

      {/* Multi-Stage Transcription / Structuring Progress */}
      {transcribing && (
        <div className="flex items-center gap-2 rounded-lg border border-[#0D9488]/20 bg-[#F0FDFA] px-3 py-2 text-xs font-medium text-[#0F766E]">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span>{t.scribeTranscribingBadge}</span>
        </div>
      )}

      {structuring && (
        <div className="flex items-center gap-2 rounded-lg border border-[#0D9488]/20 bg-[#F0FDFA] px-3 py-2 text-xs font-medium text-[#0F766E]">
          <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          <span>{t.scribeStructuringBadge}</span>
        </div>
      )}

      {/* Error State */}
      {combinedError && (
        <div className="flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#DC2626]">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{combinedError}</span>
        </div>
      )}

      {/* Editable Raw Transcript Preview + Unboxed Metadata + Red Flags */}
      {hasTranscript && (
        <div className="space-y-2.5 border-t border-[#0F2744]/8 pt-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-xs font-semibold text-[#0F2744]">{t.scribeTranscriptLabel}</span>
              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#52657D]">
                <span className="font-mono tabular-nums" dir="ltr">
                  {scribe?.detectedLanguage ? `Lang: ${scribe.detectedLanguage}` : 'Lang: auto'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums" dir="ltr">
                  {formatTimer(scribe?.durationSeconds || 0)}
                </span>
                <span aria-hidden="true">·</span>
                <span>{modeLabel(activeMode)}</span>
                {scribe?.modelUsed && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono" dir="ltr">
                      {scribe.modelUsed}
                    </span>
                  </>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={onRestructureTranscript}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#0D9488]/30 bg-white px-3 py-1 text-xs font-semibold text-[#0F766E] transition-colors hover:bg-[#F0FDFA] disabled:opacity-55 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${structuring ? 'animate-spin' : ''}`} />
              <span>{t.scribeRestructureBtn}</span>
            </button>
          </div>

          <textarea
            rows={4}
            dir="auto"
            value={rawTranscriptText}
            onChange={(e) => onUpdateScribe({ rawTranscript: e.target.value })}
            className="clinical-input w-full rounded-lg p-2.5 text-xs leading-relaxed"
          />

          {safeSegments.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowSegments((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0F766E] hover:underline cursor-pointer"
              >
                <span>
                  {lang === 'ar'
                    ? `عرض المقاطع الزمنية (${safeSegments.length})`
                    : `Timeline Segments (${safeSegments.length})`}
                </span>
                {showSegments ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
              {showSegments && (
                <div className="mt-1.5 max-h-36 overflow-y-auto space-y-1 border-t border-[#0F2744]/8 pt-2 text-[11px]">
                  {safeSegments.map((seg) => (
                    <div key={seg.id} className="flex items-start gap-2.5 text-[#334155]">
                      <span
                        className="font-mono tabular-nums text-[10px] font-medium text-[#0D9488] shrink-0 pt-0.5"
                        dir="ltr"
                      >
                        {formatTimer(seg.startSeconds)}–{formatTimer(seg.endSeconds)}
                      </span>
                      <span dir="auto">{seg.text}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {safeRedFlags.length > 0 && (
            <div className="rounded-lg border border-[#FECACA] bg-[#FEF2F2] p-3 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-[#DC2626]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{t.scribeRedFlagsTitle}</span>
              </div>
              <ul className="mt-1.5 list-disc space-y-0.5 ps-5 text-[11px] text-[#7F1D1D]">
                {safeRedFlags.map((flag, idx) => (
                  <li key={idx} dir="auto">
                    {flag}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
