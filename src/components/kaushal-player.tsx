"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Mic, MicOff } from "lucide-react";
import { clearCopy, mergeCopies, readCopy, sameAnswers, sendKaushal, writeCopy } from "@/lib/kaushal-client";

type McqQuestion = { id: string; question: string; options: { A: string; B: string; C: string; D: string }; timeSeconds: number };
type Answers = Record<string, string>;

/** Keeps answers on the server and on this device as they are given, so a reload, a failed Submit or a dead battery loses nothing. */
function useSavedAnswers(attemptId: string, part: "A" | "B", serverAnswers: Answers, savedAt: number, delay: number) {
  const [answers, setAnswers] = useState<Answers>(serverAnswers);
  const [problem, setProblem] = useState("");
  const latest = useRef<Answers>(serverAnswers);
  const saving = useRef(false);
  const stopped = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  const save = useCallback(() => {
    const run = async () => {
      if (saving.current || stopped.current) return;
      saving.current = true;
      const sent = latest.current;
      const reply = await sendKaushal(attemptId, "PUT", { set: part, answers: sent });
      saving.current = false;
      if (stopped.current) return;
      // Closed elsewhere (another tab, or the clock ran out): show where it stands instead of a step that is over.
      if (reply.submitted) { window.location.reload(); return; }
      setProblem(reply.ok ? "" : reply.status === 401 || reply.status === 403 ? reply.message : "Connection problem: your answers are kept on this device and will be saved when it returns.");
      if (reply.status === 403 || reply.status === 404) return;
      if (reply.ok && sameAnswers(sent, latest.current)) return;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void run(), reply.ok ? delay : 5000);
    };
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void run(), delay);
  }, [attemptId, part, delay]);

  // Picking the test up again: put back what was answered, from the server and from this device.
  useEffect(() => {
    const start = window.setTimeout(() => {
      latest.current = { ...mergeCopies({ answers: serverAnswers, at: savedAt }, readCopy(attemptId, part)), ...latest.current };
      setAnswers(latest.current);
      if (!sameAnswers(latest.current, serverAnswers)) save();
    }, 0);
    return () => window.clearTimeout(start);
    // Once, when this step is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId, part]);

  useEffect(() => () => { window.clearTimeout(timer.current); }, []);

  const set = useCallback((key: string, value: string) => {
    latest.current = { ...latest.current, [key]: value };
    setAnswers(latest.current);
    writeCopy(attemptId, part, latest.current);
    save();
  }, [attemptId, part, save]);

  const stop = useCallback(() => { stopped.current = true; window.clearTimeout(timer.current); }, []);
  return { answers, set, problem, latest, stop };
}

// ── Set A ──────────────────────────────────────────────────────────────────

type SetAResult = { percent: number; score: number; total: number; qualified: boolean; message: string };

function SetA({ attemptId, questions, savedAnswers, savedAt, onDone }: {
  attemptId: string; questions: McqQuestion[]; savedAnswers: Answers; savedAt: number; onDone: (result: SetAResult) => void;
}) {
  const { answers, set, problem, latest, stop } = useSavedAnswers(attemptId, "A", savedAnswers, savedAt, 500);
  const [index, setIndex] = useState(() => {
    const next = questions.findIndex((q) => !savedAnswers[q.id]);
    return next === -1 ? 0 : next;
  });
  const [left, setLeft] = useState(questions[index]?.timeSeconds ?? 30);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState("");
  const sendingRef = useRef(false);
  const advanceRef = useRef<() => void>(() => undefined);
  const question = questions[index];

  const submit = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setFailure("");
    const reply = await sendKaushal(attemptId, "POST", { action: "submitA", answers: latest.current });
    sendingRef.current = false;
    setSending(false);
    if (reply.ok && reply.percent !== undefined) {
      stop();
      clearCopy(attemptId, "A");
      onDone({ percent: reply.percent, score: reply.score ?? 0, total: reply.total ?? questions.length, qualified: Boolean(reply.qualified), message: reply.message });
    } else {
      setFailure(reply.message);
    }
  }, [attemptId, latest, onDone, questions.length, stop]);

  useEffect(() => {
    advanceRef.current = () => {
      if (index < questions.length - 1) {
        setIndex(index + 1);
        setLeft(questions[index + 1].timeSeconds);
      } else if (!sendingRef.current) {
        void submit();
      }
    };
  });

  // Each question has its own time; when it runs out the test moves on by itself.
  useEffect(() => {
    const interval = window.setInterval(() => {
      setLeft((current) => {
        if (current <= 1) { window.setTimeout(() => advanceRef.current(), 0); return 0; }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [index]);

  if (!question) return <div className="card">No Set A questions are available.</div>;
  const last = index === questions.length - 1;
  const answered = questions.filter((q) => answers[q.id]).length;

  return <div className="assessment-shell">
    <section className="card">
      <div className="assessment-top">
        <span className="badge">Set A · Question {index + 1} of {questions.length}</span>
        <div className="timer-pill"><span style={{ width: `${Math.max(0, Math.min(100, left / question.timeSeconds * 100))}%` }} />{left}s</div>
      </div>
      {problem && <p className="message error-box" role="status">{problem}</p>}
      {failure && <p className="message error-box" role="alert"><strong className="error">Not submitted yet.</strong> {failure} Your answers are kept; press Submit to try again.</p>}
      <h1>{question.question}</h1>
      <div className="assessment-options">
        {(["A", "B", "C", "D"] as const).map((option) => <button type="button" key={option} className={`option-card ${answers[question.id] === option ? "option-selected" : ""}`}
          disabled={sending} onClick={() => set(question.id, option)}>
          <strong>{option}</strong> {question.options[option]}
        </button>)}
      </div>
      <div className="assessment-nav">
        <span className="muted">Each question has its own time. There is no going back.</span>
        {last
          ? <button type="button" disabled={sending} onClick={() => { if (window.confirm("Submit Set A? You cannot change your answers afterwards.")) void submit(); }}>{sending ? "Submitting..." : "Submit Set A"}</button>
          : <button type="button" disabled={sending} onClick={() => advanceRef.current()}>Next</button>}
      </div>
    </section>
    <aside className="card">
      <h2>Progress</h2>
      <div className="progress"><span style={{ width: `${answered / questions.length * 100}%` }} /></div>
      <p>{answered} of {questions.length} answered.</p>
      <p className="muted">Your answers are saved as you go. If a question&apos;s time runs out, the test moves to the next one.</p>
    </aside>
  </div>;
}

// ── Set B ──────────────────────────────────────────────────────────────────

const LANGUAGES: [string, string][] = [
  ["en-IN", "English (India)"], ["hi-IN", "Hindi"], ["ta-IN", "Tamil"], ["te-IN", "Telugu"], ["kn-IN", "Kannada"], ["ml-IN", "Malayalam"],
  ["bn-IN", "Bengali"], ["gu-IN", "Gujarati"], ["mr-IN", "Marathi"], ["pa-IN", "Punjabi"], ["or-IN", "Odia"], ["ur-IN", "Urdu"],
];

type Recognition = {
  continuous: boolean; interimResults: boolean; lang: string; start(): void; stop(): void;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
};

function SetB({ attemptId, questions, remainingSeconds, savedAnswers, savedAt, onDone }: {
  attemptId: string; questions: string[]; remainingSeconds: number; savedAnswers: Answers; savedAt: number; onDone: () => void;
}) {
  const { answers, set, problem, latest, stop } = useSavedAnswers(attemptId, "B", savedAnswers, savedAt, 800);
  // Picking it up again: start at the first question not yet answered.
  const [index, setIndex] = useState(() => {
    const next = questions.findIndex((_, i) => !(savedAnswers[String(i)] ?? "").trim());
    return next === -1 ? questions.length - 1 : next;
  });
  const [remaining, setRemaining] = useState(remainingSeconds);
  const [expired, setExpired] = useState(remainingSeconds <= 0);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState("");
  const [language, setLanguage] = useState("en-IN");
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState("");
  const recognition = useRef<Recognition | null>(null);
  const wantListening = useRef(false);
  const sendingRef = useRef(false);
  const indexRef = useRef(0);
  // The recogniser writes into whichever question is showing.
  useEffect(() => { indexRef.current = index; }, [index]);

  const submit = useCallback(async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setFailure("");
    const reply = await sendKaushal(attemptId, "POST", { action: "submitB", answers: latest.current });
    sendingRef.current = false;
    setSending(false);
    if (reply.ok) { stop(); clearCopy(attemptId, "B"); onDone(); } else setFailure(reply.message);
  }, [attemptId, latest, onDone, stop]);

  useEffect(() => {
    if (expired) return;
    const interval = window.setInterval(() => {
      setRemaining((current) => {
        if (current <= 1) { window.clearInterval(interval); setExpired(true); return 0; }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [expired]);

  // Time over: hand in what is written, and keep trying until it gets through.
  useEffect(() => {
    if (!expired || sending) return;
    const timer = window.setTimeout(() => void submit(), failure ? 8000 : 0);
    return () => window.clearTimeout(timer);
  }, [expired, sending, failure, submit]);

  const stopListening = useCallback(() => {
    wantListening.current = false;
    try { recognition.current?.stop(); } catch { /* already stopped */ }
    recognition.current = null;
    setListening(false);
    setInterim("");
  }, []);
  useEffect(() => stopListening, [stopListening]);

  function toggleListening() {
    if (listening) { stopListening(); return; }
    const Speech = (window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;
    if (!Speech) { window.alert("Speaking your answer is not supported in this browser. Please type it, or use Chrome."); return; }
    const engine = new Speech();
    engine.continuous = true;
    engine.interimResults = true;
    engine.lang = language;
    engine.onresult = (event) => {
      let said = "";
      let partial = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const text = event.results[i][0].transcript;
        if (event.results[i].isFinal) said += `${text} `; else partial += text;
      }
      setInterim(partial);
      if (said.trim()) {
        const key = String(indexRef.current);
        const current = latest.current[key] ?? "";
        set(key, `${current}${current && !/\s$/.test(current) ? " " : ""}${said.trim()}`);
      }
    };
    // The browser stops listening after a pause; carry on while the learner wants it.
    engine.onend = () => { if (wantListening.current) { try { engine.start(); } catch { setListening(false); } } else setListening(false); };
    engine.onerror = () => undefined;
    wantListening.current = true;
    recognition.current = engine;
    try { engine.start(); setListening(true); } catch { stopListening(); }
  }

  function go(next: number) {
    stopListening();
    setIndex(next);
  }

  const key = String(index);
  const minutes = Math.floor(remaining / 60);
  const seconds = String(remaining % 60).padStart(2, "0");
  const answered = questions.filter((_, i) => (answers[String(i)] ?? "").trim()).length;

  if (expired) {
    return <div className="card assessment-result">
      <h2>Time expired</h2>
      <p>You answered {answered} of {questions.length} questions.</p>
      {failure && <p className="message error-box" role="alert"><strong className="error">Not submitted yet.</strong> {failure} It will keep trying by itself.</p>}
      <div className="button-row"><button type="button" disabled={sending} onClick={() => void submit()}>{sending ? "Submitting..." : failure ? "Try again" : "Submit answers"}</button></div>
    </div>;
  }

  return <div className="assessment-shell">
    <section className="card">
      <div className="assessment-top">
        <span className="badge">Set B · Question {index + 1} of {questions.length}</span>
        <div className="timer-pill"><span style={{ width: `${Math.max(0, Math.min(100, remaining / (20 * 60) * 100))}%` }} />{minutes}:{seconds}</div>
      </div>
      {problem && <p className="message error-box" role="status">{problem}</p>}
      {failure && <p className="message error-box" role="alert"><strong className="error">Not submitted yet.</strong> {failure} Your answers are kept; press Submit to try again.</p>}
      <h1 className="kaushal-question">{questions[index]}</h1>
      <textarea className="kaushal-answer" rows={9} value={answers[key] ?? ""} disabled={sending}
        placeholder={listening ? "Listening..." : "Type your answer here, or press Record to speak it..."}
        onChange={(event) => set(key, event.target.value)}
        onPaste={(event) => event.preventDefault()} />
      {interim && <p className="muted kaushal-interim">{interim}…</p>}
      <div className="kaushal-voice">
        <select value={language} onChange={(event) => { stopListening(); setLanguage(event.target.value); }} aria-label="Language you will speak in">
          {LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="button" className="secondary" onClick={toggleListening} disabled={sending}>
          {listening ? <><MicOff size={16} /> Stop recording</> : <><Mic size={16} /> Record audio</>}
        </button>
      </div>
      <div className="assessment-nav">
        <button type="button" className="secondary" disabled={index === 0 || sending} onClick={() => go(index - 1)}>Previous</button>
        {index + 1 < questions.length
          ? <button type="button" onClick={() => go(index + 1)}>Next</button>
          : <button type="button" disabled={sending} onClick={() => {
            const left = questions.length - answered;
            if (window.confirm(`Are you sure you want to submit?${left > 0 ? `\n\n${left} question${left === 1 ? " is" : "s are"} still unanswered.` : ""}`)) void submit();
          }}>{sending ? "Submitting..." : "Submit"}</button>}
      </div>
    </section>
    <aside className="card">
      <h2>Progress</h2>
      <div className="progress"><span style={{ width: `${answered / questions.length * 100}%` }} /></div>
      <p>{answered} of {questions.length} answered.</p>
      <p className="muted">Answer in your own words; Hindi, Hinglish or plain English are all fine. Answers of fewer than 10 words score nothing. Your answers are saved as you go, and the test submits itself when the timer reaches zero.</p>
    </aside>
  </div>;
}

// ── The sitting ────────────────────────────────────────────────────────────

type Phase = "A" | "A_result" | "B_intro" | "B";

export function KaushalPlayer({ attemptId, courseId, initial }: {
  attemptId: string;
  courseId: string;
  initial: {
    phase: "A" | "B_intro" | "B";
    setA: { questions: McqQuestion[]; savedAnswers: Answers; savedAt: number };
    setB: { questions: string[]; savedAnswers: Answers; savedAt: number; remainingSeconds: number };
    /** Set A's marks, once it has been handed in. */
    setAResult: { percent: number; score: number; total: number } | null;
  };
}) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>(initial.phase);
  const [result, setResult] = useState<SetAResult | null>(null);
  const [remaining, setRemaining] = useState(initial.setB.remainingSeconds);
  // Dealt when Set A was handed in, so the page loaded before that does not have them: the Start reply brings them.
  const [setBQuestions, setSetBQuestions] = useState(initial.setB.questions);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState("");

  async function startB() {
    setStarting(true);
    setProblem("");
    const reply = await sendKaushal(attemptId, "POST", { action: "startB" });
    setStarting(false);
    if (reply.ok && reply.remainingSeconds !== undefined && reply.questions?.length) { setSetBQuestions(reply.questions); setRemaining(reply.remainingSeconds); setPhase("B"); } else setProblem(reply.message);
  }

  if (phase === "A") {
    return <SetA attemptId={attemptId} questions={initial.setA.questions} savedAnswers={initial.setA.savedAnswers} savedAt={initial.setA.savedAt}
      onDone={(done) => { setResult(done); if (done.qualified) setPhase("A_result"); else router.refresh(); }} />;
  }
  if (phase === "A_result" || phase === "B_intro") {
    const marks = result ?? (initial.setAResult ? { ...initial.setAResult, qualified: true, message: "" } : null);
    return <div className="card assessment-result">
      <h2>Set A done</h2>
      {marks && <div className="stat">{marks.percent}%</div>}
      {marks && <p>{marks.score} of {marks.total} correct. You have qualified for <strong>Set B: subjective questions</strong>.</p>}
      <p className="muted">Ten scenario questions. Answer in your own words, typed or spoken. You have 20 minutes in all, and the clock starts when you press Start.</p>
      {problem && <p className="message error-box" role="alert">{problem}</p>}
      <div className="button-row"><button type="button" disabled={starting} onClick={() => void startB()}>{starting ? "Starting..." : "Start Set B"}</button></div>
    </div>;
  }
  return <SetB attemptId={attemptId} questions={setBQuestions} remainingSeconds={remaining} savedAnswers={initial.setB.savedAnswers}
    savedAt={initial.setB.savedAt} onDone={() => router.push(`/learn/courses/${courseId}/kaushal`)} />;
}
