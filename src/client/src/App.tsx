import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";

const FIELDS = actionFields<typeof Actions>();
type State = ApiResponse<typeof api, "getState">;
type Piece = State["pieces"][number];
type Session = State["sessions"][number];
type Status = Piece["status"];
type Feeling = Session["feeling"];
type Tab = "practice" | "pieces" | "calendar" | "me";

const NOTE_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const SOLFEGE = ["Do", "Do♯", "Re", "Re♯", "Mi", "Fa", "Fa♯", "Sol", "Sol♯", "La", "La♯", "Si"];
const STATUSES: Status[] = ["想练", "练习中", "熟练", "暂停"];
const FEELINGS: Feeling[] = ["顺畅", "有点卡", "很卡"];

function midiName(m: number) { return `${NOTE_NAMES[m % 12] ?? "C"}${Math.floor(m / 12) - 1}`; }
function midiFreq(m: number) { return 440 * Math.pow(2, (m - 69) / 12); }
function todayStr() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; }
function fmtDate(s: string) { const [, m = "", d = ""] = s.split("-"); return `${Number(m)}月${Number(d)}日`; }
function daysAgo(s: string) {
  const a = new Date(`${todayStr()}T00:00:00`).getTime();
  const b = new Date(`${s}T00:00:00`).getTime();
  return Math.round((a - b) / 86400000);
}

function suggestForPiece(piece: Piece, sessions: Session[]): string {
  const mine = sessions.filter((s) => s.pieceId === piece.id);
  const last = mine[0];
  if (piece.status === "熟练") return "保持手感：完整走一遍，录下来听一遍，再挑一处细节打磨就好。";
  if (piece.status === "暂停") return "想回来时先别从头硬啃，从上次最顺的那一段重新进入。";
  if (piece.status === "想练" && !last) return "先完整听一遍并分段标记，今天只碰第一小段，慢速、跟节拍器。";
  if (!last) return "第一次练习先慢速分段走一遍，标出最卡的一小节，下次只攻那里。";
  const gap = daysAgo(last.date);
  if (gap >= 7) return `隔了 ${gap} 天，先复习上次的下一步「${last.nextStep || piece.nextStep || "难点小节"}」，找回手感再往前推。`;
  if (last.feeling === "很卡") return `把卡住的地方单独拎出来：节拍器降到能稳住的速度，拆成 2 小节一循环，稳了再 +4。${piece.focus ? `重点盯「${piece.focus}」。` : ""}`;
  if (last.feeling === "有点卡") return "保持上次速度，把难点段连练 3 遍不求快；三遍都稳，再把前后各接一小节。";
  return "上次很顺：可以速度 +4，或把相邻两段连起来完整走一遍，留意音准别飘。";
}
function suggestForSession(feeling: Feeling, focus: string): string {
  if (feeling === "很卡") return `下一步：只练${focus ? `「${focus}」` : "卡住的小节"}，降速拆小段，稳住再提速。`;
  if (feeling === "有点卡") return "下一步：同速度重复难点 3 遍，都稳了再往前后各接一小节。";
  return "下一步：速度 +4 或连完整段走一遍，顺便录一小段回听音准。";
}

function autoCorrelate(buf: Float32Array, sampleRate: number): number {
  let rms = 0;
  for (let i = 0; i < buf.length; i++) rms += (buf[i] ?? 0) ** 2;
  rms = Math.sqrt(rms / buf.length);
  if (rms < 0.012) return -1;
  let r1 = 0, r2 = buf.length - 1;
  const th = 0.2;
  for (let i = 0; i < buf.length / 2; i++) if (Math.abs(buf[i] ?? 0) < th) { r1 = i; break; }
  for (let i = 1; i < buf.length / 2; i++) if (Math.abs(buf[buf.length - i] ?? 0) < th) { r2 = buf.length - i; break; }
  const b = buf.slice(r1, r2);
  if (b.length < 32) return -1;
  const c = new Array<number>(b.length).fill(0);
  for (let i = 0; i < b.length; i++) {
    let sum = 0;
    for (let j = 0; j < b.length - i; j++) sum += (b[j] ?? 0) * (b[j + i] ?? 0);
    c[i] = sum;
  }
  let d = 0;
  while (d < c.length - 1 && (c[d] ?? 0) > (c[d + 1] ?? 0)) d++;
  let maxVal = -1, maxPos = -1;
  for (let i = d; i < c.length; i++) if ((c[i] ?? 0) > maxVal) { maxVal = c[i] ?? 0; maxPos = i; }
  if (maxPos <= 0) return -1;
  let t0 = maxPos;
  const x1 = c[t0 - 1] ?? 0, x2 = c[t0] ?? 0, x3 = c[t0 + 1] ?? 0;
  const a = (x1 + x3 - 2 * x2) / 2, bb = (x3 - x1) / 2;
  if (a) t0 = t0 - bb / (2 * a);
  const freq = sampleRate / t0;
  return freq > 50 && freq < 2000 ? freq : -1;
}

const inputCls = "w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-2.5 text-[var(--text)] outline-none focus:border-[#d97706]";
const labelCls = "block text-sm font-medium mb-1";
const btnPrimary = "rounded-full bg-[var(--accent)] px-5 py-2.5 font-semibold text-[var(--on-accent)] disabled:opacity-50 min-h-[44px]";
const btnGhost = "rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-medium min-h-[40px]";
const chip = (on: boolean) => `rounded-full px-3.5 py-2 text-sm font-medium min-h-[40px] border ${on ? "bg-[#14332e] text-[#f7f3ea] border-[#14332e] dark:bg-[#d9a441] dark:text-[#1d1607] dark:border-[#d9a441]" : "border-[var(--border)] bg-[var(--surface)]"}`;

export function App() {
  const qc = useQueryClient();
  const state = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const [tab, setTab] = useState<Tab>("practice");
  const [notice, setNotice] = useState("");
  const invalidate = () => qc.invalidateQueries({ queryKey: ["state"] });
  const onErr = (e: unknown) => setNotice(e instanceof Error ? e.message : "操作失败，请重试");

  const data = state.data;
  const pieces = useMemo(() => data?.pieces ?? [], [data]);
  const sessions = useMemo(() => data?.sessions ?? [], [data]);
  const profile = data?.profile;

  // ---- shared audio context ----
  const audioRef = useRef<AudioContext | null>(null);
  const getCtx = useCallback(() => {
    if (!audioRef.current) audioRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    if (audioRef.current.state === "suspended") void audioRef.current.resume();
    return audioRef.current;
  }, []);
  const playTone = useCallback((midi: number, dur = 1.6) => {
    try {
      const ctx = getCtx();
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = "sine"; osc.frequency.value = midiFreq(midi);
      const t = ctx.currentTime;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.22, t + 0.03);
      gain.gain.setValueAtTime(0.22, t + dur - 0.25);
      gain.gain.linearRampToValueAtTime(0, t + dur);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t); osc.stop(t + dur);
    } catch { setNotice("这个浏览器暂时放不出参考音，换个浏览器试试"); }
  }, [getCtx]);

  // ---- pitch detection ----
  const [micOn, setMicOn] = useState(false);
  const [micError, setMicError] = useState("");
  const [freq, setFreq] = useState<number | null>(null);
  const [volume, setVolume] = useState(0);
  const [targetMidi, setTargetMidi] = useState(60);
  const [compareTarget, setCompareTarget] = useState(false);
  const [manualJudge, setManualJudge] = useState("");
  const [trail, setTrail] = useState<string[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const lastTrailRef = useRef("");

  const stopMic = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null; setMicOn(false); setFreq(null); setVolume(0);
  }, []);

  const startMic = useCallback(async () => {
    setMicError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicError("当前浏览器不支持麦克风检测。没关系——用下面手动模式：点参考音，靠耳朵对照。");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      streamRef.current = stream;
      const ctx = getCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser(); analyser.fftSize = 4096;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      setMicOn(true);
      let last = 0;
      const loop = (now: number) => {
        rafRef.current = requestAnimationFrame(loop);
        if (now - last < 90) return; last = now;
        analyser.getFloatTimeDomainData(buf);
        let rms = 0; for (let i = 0; i < buf.length; i++) rms += (buf[i] ?? 0) ** 2;
        setVolume(Math.min(1, Math.sqrt(rms / buf.length) * 4));
        const f = autoCorrelate(buf, ctx.sampleRate);
        if (f > 0) {
          setFreq((prev) => (prev && Math.abs(Math.log2(f / prev)) < 0.06 ? prev * 0.6 + f * 0.4 : f));
          const m = Math.round(69 + 12 * Math.log2(f / 440));
          const name = midiName(m);
          if (name !== lastTrailRef.current) {
            lastTrailRef.current = name;
            setTrail((t) => [...t.slice(-11), name]);
          }
        } else setFreq(null);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch {
      setMicError("麦克风没开成（可能被拒绝或被占用）。可以检查浏览器权限，或直接用下面手动模式对照参考音。");
    }
  }, [getCtx]);

  useEffect(() => () => { cancelAnimationFrame(rafRef.current); streamRef.current?.getTracks().forEach((t) => t.stop()); }, []);

  const nearestMidi = freq ? Math.round(69 + 12 * Math.log2(freq / 440)) : null;
  const refMidi = compareTarget ? targetMidi : nearestMidi;
  const cents = freq && refMidi != null ? Math.round(1200 * Math.log2(freq / midiFreq(refMidi))) : null;
  const inTune = cents != null && Math.abs(cents) <= 10;
  const needlePct = cents == null ? 50 : Math.max(2, Math.min(98, 50 + Math.max(-60, Math.min(60, cents)) * (50 / 60)));

  // ---- metronome ----
  const [bpm, setBpm] = useState(72);
  const [beats, setBeats] = useState(4);
  const [metroOn, setMetroOn] = useState(false);
  const [beatIdx, setBeatIdx] = useState(-1);
  const bpmRef = useRef(bpm); bpmRef.current = bpm;
  const beatsRef = useRef(beats); beatsRef.current = beats;
  const metroTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const nextTimeRef = useRef(0); const beatCountRef = useRef(0);
  const tapsRef = useRef<number[]>([]);
  const prefsInit = useRef(false);

  useEffect(() => {
    if (profile && !prefsInit.current) { prefsInit.current = true; setBpm(profile.bpm); setBeats(profile.beatsPerBar); }
  }, [profile]);
  const savePrefs = useMutation({ mutationFn: (v: { bpm: number; beatsPerBar: number }) => api.savePrefs(v), onError: () => {} });
  useEffect(() => {
    if (!prefsInit.current) return;
    const t = setTimeout(() => savePrefs.mutate({ bpm, beatsPerBar: beats }), 700);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bpm, beats]);

  const stopMetro = useCallback(() => {
    if (metroTimer.current) clearInterval(metroTimer.current);
    metroTimer.current = null; setMetroOn(false); setBeatIdx(-1);
  }, []);
  const startMetro = useCallback(() => {
    const ctx = getCtx();
    beatCountRef.current = 0; nextTimeRef.current = ctx.currentTime + 0.06;
    setMetroOn(true);
    metroTimer.current = setInterval(() => {
      while (nextTimeRef.current < ctx.currentTime + 0.12) {
        const beat = beatCountRef.current % beatsRef.current;
        const t = nextTimeRef.current;
        const osc = ctx.createOscillator(); const gain = ctx.createGain();
        osc.type = "sine"; osc.frequency.value = beat === 0 ? 1568 : 1046;
        gain.gain.setValueAtTime(beat === 0 ? 0.3 : 0.18, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
        osc.connect(gain).connect(ctx.destination); osc.start(t); osc.stop(t + 0.09);
        const delay = Math.max(0, (t - ctx.currentTime) * 1000);
        setTimeout(() => setBeatIdx(beat), delay);
        nextTimeRef.current += 60 / bpmRef.current;
        beatCountRef.current++;
      }
    }, 27);
  }, [getCtx]);
  useEffect(() => () => { if (metroTimer.current) clearInterval(metroTimer.current); }, []);

  const tapTempo = () => {
    const now = performance.now();
    tapsRef.current = [...tapsRef.current.filter((t) => now - t < 2200), now];
    if (tapsRef.current.length >= 2) {
      const arr = tapsRef.current;
      const avg = (arr[arr.length - 1]! - arr[0]!) / (arr.length - 1);
      setBpm(Math.max(30, Math.min(240, Math.round(60000 / avg))));
    }
  };

  // ---- practice timer ----
  const [timerSec, setTimerSec] = useState(0);
  const [timerOn, setTimerOn] = useState(false);
  useEffect(() => {
    if (!timerOn) return;
    const t = setInterval(() => setTimerSec((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [timerOn]);
  const timerLabel = `${String(Math.floor(timerSec / 60)).padStart(2, "0")}:${String(timerSec % 60).padStart(2, "0")}`;

  // ---- onboarding / profile ----
  const [dismissOnboard, setDismissOnboard] = useState(false);
  const [pName, setPName] = useState(""); const [pInst, setPInst] = useState("");
  const [pLevel, setPLevel] = useState("刚开始"); const [pGoal, setPGoal] = useState("");
  const [pDaily, setPDaily] = useState(20);
  const profileSynced = useRef(false);
  useEffect(() => {
    if (profile && !profileSynced.current) {
      profileSynced.current = true;
      setPName(profile.displayName); setPInst(profile.instrument); setPLevel(profile.level);
      setPGoal(profile.goal); setPDaily(profile.dailyMinutes);
    }
  }, [profile]);
  const saveProfile = useMutation({
    mutationFn: () => api.saveProfile({ displayName: pName.trim(), instrument: pInst.trim(), level: pLevel, goal: pGoal.trim(), dailyMinutes: pDaily }),
    onSuccess: () => { setNotice("资料已保存"); invalidate(); }, onError: onErr,
  });

  // ---- pieces & sessions ----
  const [filter, setFilter] = useState<"全部" | Status>("全部");
  const [showAdd, setShowAdd] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [form, setForm] = useState({ title: "", source: "", status: "练习中" as Status, focus: "", nextStep: "" });
  const [formErr, setFormErr] = useState("");
  const addPiece = useMutation({ mutationFn: () => api.addPiece({ ...form, title: form.title.trim() }), onSuccess: () => { setShowAdd(false); setForm({ title: "", source: "", status: "练习中", focus: "", nextStep: "" }); invalidate(); }, onError: onErr });
  const updatePiece = useMutation({ mutationFn: (id: number) => api.updatePiece({ id, ...form, title: form.title.trim() }), onSuccess: () => { setEditingId(null); invalidate(); }, onError: onErr });
  const deletePiece = useMutation({ mutationFn: (id: number) => api.deletePiece({ id }), onSuccess: () => { setConfirmDelete(null); invalidate(); }, onError: onErr });

  const [logOpen, setLogOpen] = useState(false);
  const [log, setLog] = useState({ pieceId: null as number | null, pieceTitle: "", date: todayStr(), minutes: 15, focus: "", feeling: "有点卡" as Feeling, note: "", nextStep: "" });
  const [logErr, setLogErr] = useState("");
  const [lastSuggestion, setLastSuggestion] = useState("");
  const addSession = useMutation({
    mutationFn: () => api.addSession(log),
    onSuccess: () => { setLogOpen(false); setLastSuggestion(suggestForSession(log.feeling, log.focus)); setNotice("已记下这次练习"); invalidate(); },
    onError: onErr,
  });
  const deleteSession = useMutation({ mutationFn: (id: number) => api.deleteSession({ id }), onSuccess: invalidate, onError: onErr });
  const loadExample = useMutation({ mutationFn: () => api.loadExample({}), onSuccess: () => { setNotice("示例已载入，随时可清空"); invalidate(); }, onError: onErr });
  const clearExample = useMutation({ mutationFn: () => api.clearExample({}), onSuccess: () => { setNotice("示例已清空"); invalidate(); }, onError: onErr });
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const clearAll = useMutation({ mutationFn: () => api.clearAll({}), onSuccess: () => { setConfirmClearAll(false); profileSynced.current = false; setDismissOnboard(false); setNotice("已全部清空，重新开始"); invalidate(); }, onError: onErr });

  const openLog = (piece: Piece | null, minutes?: number, date?: string) => {
    setLog({ pieceId: piece?.id ?? null, pieceTitle: piece?.title ?? "", date: date ?? todayStr(), minutes: minutes ?? 15, focus: piece?.focus ?? "", feeling: "有点卡", note: "", nextStep: piece?.nextStep ?? "" });
    setLogErr(""); setLogOpen(true); setTab("pieces");
  };

  const todayMinutes = sessions.filter((s) => s.date === todayStr()).reduce((a, s) => a + s.minutes, 0);
  const totalMinutes = sessions.reduce((a, s) => a + s.minutes, 0);
  const hasExample = pieces.some((p) => p.isExample) || sessions.some((s) => s.isExample);

  const pieceForm = (submitLabel: string, onSubmit: (e: FormEvent) => void) => (
    <form onSubmit={onSubmit} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div><label className={labelCls} htmlFor="piece-title">曲目名 *</label>
        <input id="piece-title" {...FIELDS.addPiece.title} className={inputCls} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="如：夜曲 / 一首想唱的歌" /></div>
      <div><label className={labelCls} htmlFor="piece-source">作曲 / 来源</label>
        <input id="piece-source" {...FIELDS.addPiece.source} className={inputCls} value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="可留空" /></div>
      <div><span className={labelCls}>状态</span>
        <div className="flex flex-wrap gap-2">{STATUSES.map((s) => <button key={s} type="button" aria-label={`状态 ${s}`} className={chip(form.status === s)} onClick={() => setForm({ ...form, status: s })}>{s}</button>)}</div></div>
      <div><label className={labelCls} htmlFor="piece-focus">当前难点</label>
        <input id="piece-focus" {...FIELDS.addPiece.focus} className={inputCls} value={form.focus} onChange={(e) => setForm({ ...form, focus: e.target.value })} placeholder="如：副歌高音气息不稳" /></div>
      <div><label className={labelCls} htmlFor="piece-next">我的下一步</label>
        <input id="piece-next" {...FIELDS.addPiece.nextStep} className={inputCls} value={form.nextStep} onChange={(e) => setForm({ ...form, nextStep: e.target.value })} placeholder="如：先慢速练副歌前两句" /></div>
      {formErr && <p role="alert" className="text-sm text-red-600">{formErr}</p>}
      <div className="flex gap-2">
        <button type="submit" className={btnPrimary}>{submitLabel}</button>
        <button type="button" className={btnGhost} onClick={() => { setShowAdd(false); setEditingId(null); }}>取消</button>
      </div>
    </form>
  );

  const submitPiece = (id: number | null) => (e: FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) { setFormErr("请填写曲目名"); return; }
    setFormErr("");
    if (id == null) addPiece.mutate(); else updatePiece.mutate(id);
  };

  // ---- calendar ----
  const now = new Date();
  const [calY, setCalY] = useState(now.getFullYear());
  const [calM, setCalM] = useState(now.getMonth());
  const [selDay, setSelDay] = useState(todayStr());
  const byDate = useMemo(() => {
    const map = new Map<string, number>();
    sessions.forEach((s) => map.set(s.date, (map.get(s.date) ?? 0) + s.minutes));
    return map;
  }, [sessions]);
  const streak = useMemo(() => {
    let n = 0; const d = new Date();
    const key = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
    if (!byDate.has(key(d))) d.setDate(d.getDate() - 1);
    while (byDate.has(key(d))) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }, [byDate]);
  const monthMinutes = sessions.filter((s) => s.date.startsWith(`${calY}-${String(calM + 1).padStart(2, "0")}`)).reduce((a, s) => a + s.minutes, 0);
  const weekMinutes = sessions.filter((s) => daysAgo(s.date) >= 0 && daysAgo(s.date) < 7).reduce((a, s) => a + s.minutes, 0);
  const firstDow = (new Date(calY, calM, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(calY, calM + 1, 0).getDate();
  const moveMonth = (delta: number) => { const d = new Date(calY, calM + delta, 1); setCalY(d.getFullYear()); setCalM(d.getMonth()); };

  if (state.isPending) return <div className="min-h-screen bg-[var(--bg)] p-8 text-center text-[var(--dim)]">正在打开练习室…</div>;
  if (state.error) return <div className="min-h-screen bg-[var(--bg)] p-8 text-center"><p className="mb-4">加载失败</p><button className={btnPrimary} onClick={() => state.refetch()}>重试</button></div>;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-3xl px-4 pb-32 pt-4">
        {notice && <div role="status" className="mb-3 flex items-center justify-between rounded-xl bg-[#14332e] px-4 py-2.5 text-sm text-[#f7f3ea] dark:bg-[#d9a441] dark:text-[#1d1607]"><span>{notice}</span><button aria-label="关闭提示" className="px-2" onClick={() => setNotice("")}>✕</button></div>}

        {tab === "practice" && (
          <div className="space-y-5">
            {profile && !profile.onboarded && !dismissOnboard && (
              <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <h2 className="font-serif-d text-xl font-bold">先认识一下你的练习</h2>
                <p className="mt-1 text-sm text-[var(--dim)]">填了之后建议会更贴合；不填也能直接用，之后在「我的」里改。</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div><label className={labelCls} htmlFor="on-name">怎么称呼你（可空）</label><input id="on-name" {...FIELDS.saveProfile.displayName} className={inputCls} value={pName} onChange={(e) => setPName(e.target.value)} placeholder="如：小林" /></div>
                  <div><label className={labelCls} htmlFor="on-inst">乐器 / 声乐</label>
                    <input id="on-inst" {...FIELDS.saveProfile.instrument} className={inputCls} value={pInst} onChange={(e) => setPInst(e.target.value)} placeholder="如：声乐 / 钢琴 / 吉他" list="inst-list" />
                    <datalist id="inst-list">{["声乐", "钢琴", "吉他", "小提琴", "长笛", "古筝", "二胡", "尤克里里"].map((x) => <option key={x} value={x} />)}</datalist></div>
                  <div><label className={labelCls} htmlFor="on-level">目前阶段</label>
                    <select id="on-level" className={inputCls} value={pLevel} onChange={(e) => setPLevel(e.target.value)}>
                      {["刚开始", "学了几个月", "一两年", "多年基础"].map((x) => <option key={x}>{x}</option>)}
                    </select></div>
                  <div><label className={labelCls} htmlFor="on-daily">每天想练（分钟）</label>
                    <input id="on-daily" {...FIELDS.saveProfile.dailyMinutes} className={inputCls} value={pDaily} onChange={(e) => setPDaily(Number(e.target.value) || 20)} /></div>
                  <div className="sm:col-span-2"><label className={labelCls} htmlFor="on-goal">小目标（可空）</label><input id="on-goal" {...FIELDS.saveProfile.goal} className={inputCls} value={pGoal} onChange={(e) => setPGoal(e.target.value)} placeholder="如：一个月内唱稳一首歌" /></div>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className={btnPrimary} disabled={saveProfile.isPending} onClick={() => saveProfile.mutate()}>保存，开始练习</button>
                  <button className={btnGhost} onClick={() => setDismissOnboard(true)}>先逛逛</button>
                  {!hasExample && <button className={btnGhost} onClick={() => loadExample.mutate()}>载入示例看看</button>}
                </div>
              </section>
            )}

            {/* Pitch dial */}
            <section className="overflow-hidden rounded-3xl bg-[#14332e] text-[#f7f3ea] shadow-lg">
              <div className="p-5 sm:p-7">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-serif-d text-lg font-bold">♩ 音高检测</h2>
                  <span className="text-sm opacity-80">{profile?.instrument ? `${profile.instrument} · ` : ""}今日已练 {todayMinutes} 分钟</span>
                </div>
                <div className="py-4 text-center" aria-live="polite">
                  <div className={`font-serif-d text-7xl font-bold leading-none sm:text-8xl ${inTune ? "text-[#7ee2a0]" : ""}`}>
                    {freq && nearestMidi != null ? midiName(nearestMidi) : "—"}
                  </div>
                  <div className="mt-2 text-sm opacity-85">
                    {freq ? `${freq.toFixed(1)} Hz · ${SOLFEGE[(nearestMidi ?? 60) % 12]} · ${cents != null ? (cents === 0 ? "正准" : cents > 0 ? `偏高 ${cents} 音分` : `偏低 ${Math.abs(cents)} 音分`) : ""}` : micOn ? "唱一个长音，或弹一个单音…" : "开启麦克风后，这里会显示你唱/弹的音"}
                  </div>
                </div>
                {/* needle */}
                <div className="relative mx-auto h-10 max-w-md" aria-hidden="true">
                  <div className="absolute inset-x-0 top-4 h-2 rounded-full bg-white/15" />
                  <div className="absolute left-1/2 top-1 h-8 w-0.5 -translate-x-1/2 bg-[#7ee2a0]" />
                  {[-50, -25, 25, 50].map((c) => <div key={c} className="absolute top-2.5 h-5 w-px bg-white/35" style={{ left: `${50 + c * (50 / 60)}%` }} />)}
                  <div className={`absolute top-0 h-10 w-1.5 -translate-x-1/2 rounded-full transition-all duration-100 ${inTune ? "bg-[#7ee2a0]" : "bg-[#e8a33d]"}`} style={{ left: `${needlePct}%` }} />
                  <span className="absolute left-0 top-8 text-xs opacity-70">偏低</span>
                  <span className="absolute right-0 top-8 text-xs opacity-70">偏高</span>
                </div>
                <div className="mx-auto mt-5 h-1.5 max-w-md overflow-hidden rounded-full bg-white/15" aria-label="输入音量">
                  <div className="h-full bg-[#e8a33d] transition-all" style={{ width: `${Math.round(volume * 100)}%` }} />
                </div>
                {trail.length > 0 && <p className="mt-3 text-center text-sm tracking-wide opacity-85">刚才的音：{trail.join(" → ")}</p>}
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {!micOn
                    ? <button className="min-h-[48px] rounded-full bg-[#e8a33d] px-6 font-bold text-[#1d1607]" onClick={startMic}>🎙 开启麦克风检测</button>
                    : <button className="min-h-[48px] rounded-full bg-white/15 px-6 font-bold" onClick={stopMic}>停止检测</button>}
                  <button className={`min-h-[48px] rounded-full px-5 font-medium ${compareTarget ? "bg-[#f7f3ea] text-[#14332e]" : "bg-white/15"}`} aria-pressed={compareTarget} onClick={() => setCompareTarget(!compareTarget)}>
                    {compareTarget ? `对照目标音 ${midiName(targetMidi)}` : "对照目标音"}
                  </button>
                </div>
                {micError && <p role="alert" className="mx-auto mt-4 max-w-md rounded-xl bg-white/10 p-3 text-center text-sm">{micError}</p>}
                <p className="mt-3 text-center text-xs opacity-65">声音只在你的浏览器里分析，不上传、不录音。</p>
              </div>
            </section>

            {/* Manual reference */}
            <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <h3 className="font-serif-d text-lg font-bold">参考音 · 手动对照</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">点一个音听参考，再唱/弹同一个音对照。没麦克风权限时就靠耳朵判断，然后选下面的感受。</p>
              <div className="mt-4 grid grid-cols-7 gap-1.5">
                {Array.from({ length: 13 }, (_, i) => 60 + i).map((m) => {
                  const black = [1, 3, 6, 8, 10].includes(m % 12);
                  return (
                    <button key={m} aria-label={`参考音 ${midiName(m)}`} onClick={() => { setTargetMidi(m); playTone(m); setManualJudge(""); }}
                      className={`min-h-[52px] rounded-xl text-sm font-semibold ${targetMidi === m ? "bg-[#d97706] text-white" : black ? "bg-[#26332e] text-[#f7f3ea]" : "border border-[var(--border)] bg-[var(--bg)]"}`}>
                      {midiName(m)}<span className="block text-[11px] font-normal opacity-75">{SOLFEGE[m % 12]}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button className={btnGhost} onClick={() => playTone(targetMidi, 2.5)}>再听一遍 {midiName(targetMidi)}（长音）</button>
                <button className={btnGhost} aria-label="目标音降八度" onClick={() => setTargetMidi(Math.max(36, targetMidi - 12))}>− 八度</button>
                <button className={btnGhost} aria-label="目标音升八度" onClick={() => setTargetMidi(Math.min(84, targetMidi + 12))}>+ 八度</button>
                <span className="text-sm text-[var(--dim)]">目标 {midiName(targetMidi)} · {midiFreq(targetMidi).toFixed(1)} Hz</span>
              </div>
              <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="手动判断">
                {["我偏低了", "差不多准", "我偏高了"].map((j) => (
                  <button key={j} className={chip(manualJudge === j)} onClick={() => setManualJudge(j)}>{j}</button>
                ))}
              </div>
              {manualJudge && <p className="mt-3 rounded-xl bg-[var(--bg)] p-3 text-sm">
                {manualJudge === "差不多准" ? "很好，保持这个位置再唱两遍巩固，然后换下一个音。" : manualJudge === "我偏低了" ? "试着气息再托一点、想象声音往前上方送，别用喉咙硬顶；再对照参考音来一遍。" : "放松一点，气息别冲太猛，想象声音落在参考音上，再对照来一遍。"}
              </p>}
            </section>

            {/* Metronome + timer */}
            <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-serif-d text-lg font-bold">节拍器</h3>
                <span className="text-sm text-[var(--dim)]">{beats} 拍一小节 · 第一拍重音</span>
              </div>
              <div className="mt-3 flex items-center justify-center gap-4">
                <button aria-label="速度减一" className="h-12 w-12 rounded-full border border-[var(--border)] text-2xl" onClick={() => setBpm(Math.max(30, bpm - 1))}>−</button>
                <div className="text-center">
                  <div className="font-serif-d text-6xl font-bold leading-none">{bpm}</div>
                  <div className="mt-1 text-xs text-[var(--dim)]">BPM · {bpm < 60 ? "慢练" : bpm < 90 ? "舒缓" : bpm < 120 ? "中速" : "快板"}</div>
                </div>
                <button aria-label="速度加一" className="h-12 w-12 rounded-full border border-[var(--border)] text-2xl" onClick={() => setBpm(Math.min(240, bpm + 1))}>+</button>
              </div>
              <div className="mt-4 flex justify-center gap-2.5" aria-hidden="true">
                {Array.from({ length: beats }, (_, i) => (
                  <span key={i} className={`h-4 w-4 rounded-full transition-all ${beatIdx === i ? (i === 0 ? "scale-125 bg-[#d97706]" : "scale-125 bg-[#16a34a]") : "bg-[var(--border)]"}`} />
                ))}
              </div>
              <label className="mt-4 block text-sm" htmlFor="bpm-slider">速度</label>
              <input id="bpm-slider" type="range" min={30} max={240} value={bpm} onChange={(e) => setBpm(Number(e.target.value))} className="w-full accent-[#d97706]" />
              <div className="mt-2 flex flex-wrap gap-2">
                {[50, 60, 72, 96, 120].map((v) => <button key={v} className={chip(bpm === v)} aria-label={`速度 ${v}`} onClick={() => setBpm(v)}>{v}</button>)}
                <button className={btnGhost} onClick={tapTempo}>点按测速</button>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="text-sm">拍号</span>
                {[2, 3, 4, 6].map((v) => <button key={v} className={chip(beats === v)} aria-label={`${v} 拍一小节`} onClick={() => setBeats(v)}>{v}/4</button>)}
              </div>
              <button className={`mt-5 w-full min-h-[52px] rounded-full text-lg font-bold ${metroOn ? "bg-[#b91c1c] text-white" : "bg-[var(--accent)] text-[var(--on-accent)]"}`}
                onClick={() => (metroOn ? stopMetro() : startMetro())}>
                {metroOn ? "■ 停止节拍器" : "▶ 开始节拍器"}
              </button>

              <div className="mt-6 border-t border-[var(--border)] pt-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div><div className="text-sm text-[var(--dim)]">练习计时</div><div className="font-serif-d text-3xl font-bold">{timerLabel}</div></div>
                  <div className="flex flex-wrap gap-2">
                    <button className={btnGhost} onClick={() => setTimerOn(!timerOn)}>{timerOn ? "暂停计时" : "开始计时"}</button>
                    <button className={btnGhost} onClick={() => { setTimerOn(false); setTimerSec(0); }}>清零</button>
                    <button className={btnPrimary} disabled={timerSec < 30} onClick={() => openLog(null, Math.max(1, Math.round(timerSec / 60)))}>记为一次练习</button>
                  </div>
                </div>
                {timerSec > 0 && timerSec < 30 && <p className="mt-1 text-xs text-[var(--dim)]">练满 30 秒后可一键记录。</p>}
              </div>
            </section>
          </div>
        )}

        {tab === "pieces" && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-serif-d text-2xl font-bold">曲目与练习记录</h2>
              <div className="flex gap-2">
                <button className={btnGhost} onClick={() => openLog(null)}>＋ 记一次练习</button>
                <button className={btnPrimary} onClick={() => { setShowAdd(!showAdd); setEditingId(null); setForm({ title: "", source: "", status: "练习中", focus: "", nextStep: "" }); }}>＋ 加曲目</button>
              </div>
            </div>
            <p className="text-sm text-[var(--dim)]">不打分、不排名。每次只记感受和下一步，慢慢来。</p>
            {lastSuggestion && <p className="rounded-2xl border border-[#16a34a]/40 bg-[#16a34a]/10 p-4 text-sm">💡 {lastSuggestion}</p>}

            {logOpen && (
              <form className="space-y-3 rounded-2xl border-2 border-[#d97706]/50 bg-[var(--surface)] p-4" onSubmit={(e) => {
                e.preventDefault();
                if (!log.pieceTitle.trim() && log.pieceId == null) { setLogErr("选一首曲目，或填这次练了什么"); return; }
                if (log.minutes < 1) { setLogErr("分钟数至少 1"); return; }
                setLogErr(""); addSession.mutate();
              }}>
                <h3 className="font-bold">记一次练习</h3>
                <div><label className={labelCls} htmlFor="log-piece">曲目</label>
                  <select id="log-piece" className={inputCls} value={log.pieceId ?? ""} onChange={(e) => {
                    const id = e.target.value ? Number(e.target.value) : null;
                    const p = pieces.find((x) => x.id === id);
                    setLog({ ...log, pieceId: id, pieceTitle: p?.title ?? log.pieceTitle });
                  }}>
                    <option value="">自由练习（手填）</option>
                    {pieces.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
                  </select></div>
                {log.pieceId == null && <div><label className={labelCls} htmlFor="log-title">练了什么 *</label>
                  <input id="log-title" {...FIELDS.addSession.pieceTitle} className={inputCls} value={log.pieceTitle} onChange={(e) => setLog({ ...log, pieceTitle: e.target.value })} placeholder="如：长音练习 / 音阶" /></div>}
                <div className="grid grid-cols-2 gap-3">
                  <div><label className={labelCls} htmlFor="log-date">日期</label><input id="log-date" type="date" className={inputCls} value={log.date} onChange={(e) => setLog({ ...log, date: e.target.value })} /></div>
                  <div><label className={labelCls} htmlFor="log-min">分钟</label><input id="log-min" {...FIELDS.addSession.minutes} className={inputCls} value={log.minutes} onChange={(e) => setLog({ ...log, minutes: Number(e.target.value) || 0 })} /></div>
                </div>
                <div><span className={labelCls}>这次的感觉</span>
                  <div className="flex flex-wrap gap-2">{FEELINGS.map((f) => <button key={f} type="button" aria-label={`感觉 ${f}`} className={chip(log.feeling === f)} onClick={() => setLog({ ...log, feeling: f })}>{f}</button>)}</div></div>
                <div><label className={labelCls} htmlFor="log-focus">重点练了</label><input id="log-focus" {...FIELDS.addSession.focus} className={inputCls} value={log.focus} onChange={(e) => setLog({ ...log, focus: e.target.value })} placeholder="如：副歌高音 / 左手伴奏型" /></div>
                <div><label className={labelCls} htmlFor="log-note">备注</label><textarea id="log-note" {...FIELDS.addSession.note} className={inputCls} rows={2} value={log.note} onChange={(e) => setLog({ ...log, note: e.target.value })} placeholder="哪里卡、哪里顺，写一句就好" /></div>
                <div><label className={labelCls} htmlFor="log-next">下次先练</label><input id="log-next" {...FIELDS.addSession.nextStep} className={inputCls} value={log.nextStep} onChange={(e) => setLog({ ...log, nextStep: e.target.value })} /></div>
                {logErr && <p role="alert" className="text-sm text-red-600">{logErr}</p>}
                <div className="flex gap-2"><button type="submit" className={btnPrimary} disabled={addSession.isPending}>保存记录</button>
                  <button type="button" className={btnGhost} onClick={() => setLogOpen(false)}>取消</button></div>
              </form>
            )}

            {showAdd && pieceForm("保存曲目", submitPiece(null))}

            <div className="flex flex-wrap gap-2">
              {(["全部", ...STATUSES] as const).map((s) => <button key={s} className={chip(filter === s)} aria-label={`筛选 ${s}`} onClick={() => setFilter(s)}>{s}</button>)}
            </div>

            {pieces.length === 0 && (
              <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
                <p className="font-serif-d text-lg font-bold">还没有曲目</p>
                <p className="mt-1 text-sm text-[var(--dim)]">加一首你正在练或想练的，或者先载入示例看看样子。</p>
                <div className="mt-4 flex justify-center gap-2">
                  <button className={btnPrimary} onClick={() => setShowAdd(true)}>加第一首</button>
                  <button className={btnGhost} onClick={() => loadExample.mutate()}>载入示例</button>
                </div>
              </div>
            )}

            {pieces.filter((p) => filter === "全部" || p.status === filter).map((p) => {
              const mine = sessions.filter((s) => s.pieceId === p.id);
              const mins = mine.reduce((a, s) => a + s.minutes, 0);
              return (
                <article key={p.id} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-serif-d text-lg font-bold">{p.title}{p.isExample && <span className="ml-2 rounded-full bg-[#d97706]/15 px-2 py-0.5 text-xs font-sans font-medium text-[#b45309]">示例</span>}</h3>
                      {p.source && <p className="text-sm text-[var(--dim)]">{p.source}</p>}
                    </div>
                    <span className="rounded-full bg-[#14332e]/10 px-3 py-1 text-sm font-medium dark:bg-white/10">{p.status}</span>
                  </div>
                  <p className="mt-2 text-sm text-[var(--dim)]">练过 {mine.length} 次 · 累计 {mins} 分钟{mine[0] ? ` · 上次 ${fmtDate(mine[0].date)}` : ""}</p>
                  {p.focus && <p className="mt-2 text-sm"><b>难点：</b>{p.focus}</p>}
                  {p.nextStep && <p className="mt-1 text-sm"><b>我的下一步：</b>{p.nextStep}</p>}
                  <p className="mt-3 rounded-xl bg-[var(--bg)] p-3 text-sm">💡 <b>下一步建议：</b>{suggestForPiece(p, sessions)}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button className={btnPrimary} onClick={() => openLog(p)}>记一次练习</button>
                    <button className={btnGhost} onClick={() => { setEditingId(editingId === p.id ? null : p.id); setShowAdd(false); setForm({ title: p.title, source: p.source, status: p.status, focus: p.focus, nextStep: p.nextStep }); }}>编辑</button>
                    {confirmDelete === p.id
                      ? <><button className="min-h-[40px] rounded-full bg-[#b91c1c] px-4 text-sm font-bold text-white" onClick={() => deletePiece.mutate(p.id)}>确认删除</button>
                        <button className={btnGhost} onClick={() => setConfirmDelete(null)}>不删了</button></>
                      : <button className={btnGhost} aria-label={`删除 ${p.title}`} onClick={() => setConfirmDelete(p.id)}>删除</button>}
                  </div>
                  {editingId === p.id && <div className="mt-3">{pieceForm("保存修改", submitPiece(p.id))}</div>}
                </article>
              );
            })}

            {sessions.length > 0 && (
              <section>
                <h3 className="mb-2 font-serif-d text-lg font-bold">最近记录</h3>
                <ul className="space-y-2">
                  {sessions.slice(0, 12).map((s) => (
                    <li key={s.id} className="flex items-start justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                      <div className="text-sm">
                        <b>{s.pieceTitle || "自由练习"}</b> · {fmtDate(s.date)} · {s.minutes} 分钟 · {s.feeling}{s.isExample ? " · 示例" : ""}
                        {s.focus && <div className="text-[var(--dim)]">重点：{s.focus}</div>}
                        {s.note && <div className="text-[var(--dim)]">{s.note}</div>}
                        {s.nextStep && <div>下次：{s.nextStep}</div>}
                      </div>
                      <button className="shrink-0 rounded-full border border-[var(--border)] px-3 py-1.5 text-xs" aria-label={`删除记录 ${s.pieceTitle} ${s.date}`} onClick={() => deleteSession.mutate(s.id)}>删除</button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {tab === "calendar" && (
          <div className="space-y-4">
            <h2 className="font-serif-d text-2xl font-bold">练习日历</h2>
            <div className="grid grid-cols-3 gap-2 text-center">
              {[["连续练习", `${streak} 天`], ["近 7 天", `${weekMinutes} 分钟`], ["本月", `${monthMinutes} 分钟`]].map(([k, v]) => (
                <div key={k} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
                  <div className="font-serif-d text-xl font-bold">{v}</div><div className="text-xs text-[var(--dim)]">{k}</div>
                </div>
              ))}
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium">今日 {todayMinutes} / {profile?.dailyMinutes ?? 20} 分钟</span>
                <span className="text-sm text-[var(--dim)]">{todayMinutes >= (profile?.dailyMinutes ?? 20) ? "今天达标啦 🎉" : "慢慢来，练一点也算"}</span>
              </div>
              <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--bg)]">
                <div className="h-full rounded-full bg-[#16a34a] transition-all" style={{ width: `${Math.min(100, (todayMinutes / Math.max(1, profile?.dailyMinutes ?? 20)) * 100)}%` }} />
              </div>
            </div>
            <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="mb-3 flex items-center justify-between">
                <button className={btnGhost} aria-label="上个月" onClick={() => moveMonth(-1)}>‹ 上月</button>
                <h3 className="font-serif-d text-lg font-bold">{calY} 年 {calM + 1} 月</h3>
                <button className={btnGhost} aria-label="下个月" onClick={() => moveMonth(1)}>下月 ›</button>
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-xs text-[var(--dim)]">
                {["一", "二", "三", "四", "五", "六", "日"].map((d) => <div key={d} className="py-1">周{d}</div>)}
              </div>
              <div className="grid grid-cols-7 gap-1">
                {Array.from({ length: firstDow }, (_, i) => <div key={`e${i}`} />)}
                {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                  const key = `${calY}-${String(calM + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                  const mins = byDate.get(key) ?? 0;
                  const isToday = key === todayStr();
                  return (
                    <button key={key} aria-label={`${calM + 1}月${day}日${mins ? ` 练了${mins}分钟` : ""}`} onClick={() => setSelDay(key)}
                      className={`min-h-[52px] rounded-xl p-1 text-sm ${selDay === key ? "ring-2 ring-[#d97706]" : ""} ${mins ? "bg-[#14332e] text-[#f7f3ea] dark:bg-[#2c5a4e]" : "bg-[var(--bg)]"} ${isToday ? "font-bold underline underline-offset-4" : ""}`}>
                      {day}
                      {mins > 0 && <span className="block text-[11px] opacity-85">{mins}分</span>}
                    </button>
                  );
                })}
              </div>
            </section>
            <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold">{fmtDate(selDay)}{selDay === todayStr() ? "（今天）" : ""}</h3>
                <button className={btnGhost} onClick={() => openLog(null, 15, selDay)}>＋ 补记这天</button>
              </div>
              {sessions.filter((s) => s.date === selDay).length === 0
                ? <p className="mt-2 text-sm text-[var(--dim)]">这天还没有记录。休息也是练习的一部分。</p>
                : <ul className="mt-2 space-y-2">{sessions.filter((s) => s.date === selDay).map((s) => (
                  <li key={s.id} className="rounded-xl bg-[var(--bg)] p-3 text-sm">
                    <b>{s.pieceTitle || "自由练习"}</b> · {s.minutes} 分钟 · {s.feeling}
                    {s.note && <div className="text-[var(--dim)]">{s.note}</div>}
                    {s.nextStep && <div>下次：{s.nextStep}</div>}
                  </li>))}</ul>}
            </section>
          </div>
        )}

        {tab === "me" && (
          <div className="space-y-4">
            <h2 className="font-serif-d text-2xl font-bold">我的练习资料</h2>
            <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <p className="text-sm text-[var(--dim)]">累计练习 {totalMinutes} 分钟 · {sessions.length} 次 · {pieces.length} 首曲目{profile?.goal ? ` · 目标：${profile.goal}` : ""}</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div><label className={labelCls} htmlFor="me-name">称呼</label><input id="me-name" {...FIELDS.saveProfile.displayName} className={inputCls} value={pName} onChange={(e) => setPName(e.target.value)} /></div>
                <div><label className={labelCls} htmlFor="me-inst">乐器 / 声乐</label><input id="me-inst" {...FIELDS.saveProfile.instrument} className={inputCls} value={pInst} onChange={(e) => setPInst(e.target.value)} list="inst-list" /></div>
                <div><label className={labelCls} htmlFor="me-level">阶段</label>
                  <select id="me-level" className={inputCls} value={pLevel} onChange={(e) => setPLevel(e.target.value)}>
                    {["刚开始", "学了几个月", "一两年", "多年基础"].map((x) => <option key={x}>{x}</option>)}
                  </select></div>
                <div><label className={labelCls} htmlFor="me-daily">每天目标（分钟）</label><input id="me-daily" {...FIELDS.saveProfile.dailyMinutes} className={inputCls} value={pDaily} onChange={(e) => setPDaily(Number(e.target.value) || 20)} /></div>
                <div className="sm:col-span-2"><label className={labelCls} htmlFor="me-goal">小目标</label><input id="me-goal" {...FIELDS.saveProfile.goal} className={inputCls} value={pGoal} onChange={(e) => setPGoal(e.target.value)} /></div>
              </div>
              <button className={`${btnPrimary} mt-4`} disabled={saveProfile.isPending} onClick={() => saveProfile.mutate()}>保存资料</button>
            </section>
            <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
              <h3 className="font-bold">示例与数据</h3>
              <p className="mt-1 text-sm text-[var(--dim)]">示例只是帮你看清用法，清空不影响你自己的记录。所有记录都保存在这个空间里。</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {!hasExample
                  ? <button className={btnGhost} onClick={() => loadExample.mutate()}>载入示例</button>
                  : <button className={btnGhost} onClick={() => clearExample.mutate()}>清空示例</button>}
                {!confirmClearAll
                  ? <button className={btnGhost} onClick={() => setConfirmClearAll(true)}>清空全部数据</button>
                  : <><button className="min-h-[40px] rounded-full bg-[#b91c1c] px-4 text-sm font-bold text-white" onClick={() => clearAll.mutate()}>确认清空全部</button>
                    <button className={btnGhost} onClick={() => setConfirmClearAll(false)}>取消</button></>}
              </div>
            </section>
            <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm leading-relaxed">
              <h3 className="font-bold">小提示</h3>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-[var(--dim)]">
                <li>音高检测适合单音（唱长音、弹单音）；和弦与伴奏会让判断变难。</li>
                <li>环境安静、离麦克风近一点，指针会更稳。</li>
                <li>练不动时降速拆小段，比硬冲十遍更有效。</li>
              </ul>
            </section>
          </div>
        )}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-[var(--border)] bg-[var(--surface)]/95 pb-safe backdrop-blur" aria-label="主导航">
        <div className="mx-auto grid max-w-3xl grid-cols-4">
          {([["practice", "♩", "练习"], ["pieces", "♪", "曲目"], ["calendar", "▦", "日历"], ["me", "○", "我的"]] as [Tab, string, string][]).map(([t, icon, label]) => (
            <button key={t} aria-label={label} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-0.5 text-sm ${tab === t ? "font-bold text-[#b45309] dark:text-[#d9a441]" : "text-[var(--dim)]"}`}>
              <span className="text-lg leading-none" aria-hidden="true">{icon}</span>{label}
            </button>
          ))}
        </div>
      </nav>
    </div>
  );
}
