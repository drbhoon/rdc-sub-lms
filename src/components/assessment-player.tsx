"use client";

import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { HeldSeconds, TEST_SUBMITTED } from "@/components/test-start";
import { combineDrafts, sameDraft, type Choice, type Draft } from "@/lib/assessment-draft";
import { clearDeviceCopy, readDeviceCopy, sendAnswers, writeDeviceCopy } from "@/lib/attempt-client";

type Question = {
  id: string;
  order: number;
  questionText: string;
  options: { A: string; B: string; C: string; D: string };
};

type Result = { scorePercent: number; passed: boolean; message: string };

export function AssessmentPlayer({ attemptId, questions, timeLimitSeconds, initialRemainingSeconds, savedAnswers, savedAt }: {
  attemptId: string; questions: Question[]; timeLimitSeconds: number;
  /** For an attempt picked up again: the time it has left, so reloading never hands out a fresh clock. */
  initialRemainingSeconds?: number;
  /** What the server already holds for this attempt, and when it was saved. */
  savedAnswers: Draft;
  savedAt: number;
}) {
  const [index, setIndex] = useState(0);
  const [selected, setSelected] = useState<Draft>(savedAnswers);
  const [finished, setFinished] = useState(false);
  const [expired, setExpired] = useState(false);
  // Time spent on the proctoring steps has already gone from a clock that was running (a final's).
  const held = useContext(HeldSeconds);
  const [remaining, setRemaining] = useState(initialRemainingSeconds === undefined ? timeLimitSeconds : Math.max(0, initialRemainingSeconds - held));
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  /** The answers as they are this instant, for the calls that run outside rendering. */
  const latest = useRef<Draft>(savedAnswers);
  const saving = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const submitting = useRef(false);
  const done = useRef(false);

  const question = questions[index];
  const answeredCount = questions.filter((item) => selected[item.id]).length;

  // Save to the server. One call at a time; if more was picked meanwhile, or it failed, go round again.
  const save = useCallback(() => {
    const run = async () => {
      if (saving.current || done.current || submitting.current) return;
      saving.current = true;
      const sent = latest.current;
      const reply = await sendAnswers(attemptId, "PUT", sent);
      saving.current = false;
      if (done.current) return;
      // Submitted elsewhere (another tab, or the clock ran out): show the result instead of a test that is over.
      if (reply.submitted) { window.location.reload(); return; }
      // No answer or a server fault passes by itself; a refusal (signed out, view-only) says why.
      setProblem(reply.ok ? "" : reply.status === 401 || reply.status === 403 ? reply.message : "Connection problem: your answers are kept on this device and will be saved when it returns.");
      if (reply.status === 403 || reply.status === 404) return;
      if (reply.ok && sameDraft(sent, latest.current)) return;
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => void run(), reply.ok ? 500 : 5000);
    };
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void run(), 500);
  }, [attemptId]);

  // Picking the test up again (after a reload, a failed submit or a closed tab): put back what was answered.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const restored = combineDrafts({ answers: savedAnswers, at: savedAt }, readDeviceCopy(attemptId));
      latest.current = { ...restored, ...latest.current };
      setSelected(latest.current);
      if (Object.keys(latest.current).length) {
        const next = questions.findIndex((item) => !latest.current[item.id]);
        setIndex(next === -1 ? questions.length - 1 : next);
      }
      if (!sameDraft(latest.current, savedAnswers)) save();
    }, 0);
    return () => window.clearTimeout(timer);
    // Once, when this attempt is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId]);

  useEffect(() => () => window.clearTimeout(saveTimer.current), []);

  const submit = useCallback(async () => {
    if (submitting.current || done.current) return;
    submitting.current = true;
    setSending(true);
    setFailure("");
    window.clearTimeout(saveTimer.current);
    const reply = await sendAnswers(attemptId, "POST", latest.current);
    submitting.current = false;
    setSending(false);
    if (reply.ok && reply.scorePercent !== undefined) {
      done.current = true;
      clearDeviceCopy(attemptId);
      window.dispatchEvent(new Event(TEST_SUBMITTED));
      setResult({ scorePercent: reply.scorePercent, passed: Boolean(reply.passed), message: reply.message });
    } else if (reply.submitted) {
      // Over already, here or on the server (proctoring stopped it): show that instead of asking for another try.
      done.current = true;
      window.location.reload();
    } else {
      setFailure(reply.message);
    }
  }, [attemptId]);

  useEffect(() => {
    if (!questions.length || finished || result) return;
    const interval = window.setInterval(() => {
      setRemaining((current) => {
        if (current <= 1) {
          window.clearInterval(interval);
          setExpired(true);
          setFinished(true);
          return 0;
        }
        return current - 1;
      });
    }, 1000);
    return () => window.clearInterval(interval);
  }, [finished, questions.length, result]);

  // Time over: submit by itself, and keep trying until it gets through.
  useEffect(() => {
    if (!expired || result || sending) return;
    const timer = window.setTimeout(() => void submit(), failure ? 8000 : 0);
    return () => window.clearTimeout(timer);
  }, [expired, result, sending, failure, submit]);

  // Submitting is one step with a warning: the old "Review and submit" page only
  // repeated the count, and Previous already lets the learner go back over answers.
  function confirmAndSubmit() {
    const left = questions.length - answeredCount;
    const unanswered = left > 0 ? `\n\n${left} question${left === 1 ? " is" : "s are"} still unanswered.` : "";
    if (window.confirm(`Are you sure you want to submit?${unanswered}`)) void submit();
  }

  function recordAnswer(choice: Choice) {
    if (!question || finished || sending) return;
    latest.current = { ...latest.current, [question.id]: choice };
    setSelected(latest.current);
    writeDeviceCopy(attemptId, latest.current);
    save();
  }

  if (!questions.length) return <div className="card">No assessment questions are available.</div>;

  if (result) {
    return <div className="card assessment-result">
      <h2>{result.passed ? "Assessment passed" : "Assessment submitted"}</h2>
      <div className="stat">{result.scorePercent}%</div>
      <p>{result.message}</p>
      <a className="button secondary" href="../">Back to course</a>
    </div>;
  }

  // Only the clock ends the test without the learner pressing Submit.
  if (finished) {
    return <div className="card assessment-result">
      <h2>Time expired</h2>
      <p>You answered {answeredCount} of {questions.length} questions.</p>
      {failure && <p className="message error-box" role="alert"><strong className="error">Not submitted yet.</strong> {failure} It will keep trying by itself.</p>}
      <div className="button-row">
        <button type="button" disabled={sending} onClick={() => void submit()}>{sending ? "Submitting..." : failure ? "Try again" : "Submit final answers"}</button>
      </div>
    </div>;
  }

  const timerPercent = Math.max(0, Math.min(100, remaining / timeLimitSeconds * 100));
  const minutes = Math.floor(remaining / 60);
  const seconds = String(remaining % 60).padStart(2, "0");
  return <div className="assessment-shell">
    <section className="card">
      <div className="assessment-top">
        <span className="badge">Question {index + 1} of {questions.length}</span>
        <div className="timer-pill"><span style={{ width: `${timerPercent}%` }} />{minutes}:{seconds}</div>
      </div>
      {problem && <p className="message error-box" role="status">{problem}</p>}
      {failure && <p className="message error-box" role="alert"><strong className="error">Not submitted yet.</strong> {failure} Your answers are kept; press Submit to try again.</p>}
      <h1>{question.questionText}</h1>
      <div className="assessment-options">
        {(["A", "B", "C", "D"] as const).map((option) => <button type="button" className={`option-card ${selected[question.id] === option ? "option-selected" : ""}`} key={option} onClick={() => recordAnswer(option)}>
          <strong>{option}</strong> {question.options[option]}
        </button>)}
      </div>
      <div className="assessment-nav">
        <button type="button" className="secondary" disabled={index === 0 || sending} onClick={() => setIndex((current) => Math.max(0, current - 1))}>Previous</button>
        {index + 1 < questions.length
          ? <button type="button" onClick={() => setIndex((current) => Math.min(questions.length - 1, current + 1))}>Next</button>
          : <button type="button" disabled={sending} onClick={confirmAndSubmit}>{sending ? "Submitting..." : "Submit"}</button>}
      </div>
    </section>
    <aside className="card">
      <h2>Progress</h2>
      <div className="progress"><span style={{ width: `${answeredCount / questions.length * 100}%` }} /></div>
      <p>{answeredCount} of {questions.length} answered.</p>
      <p className="muted">Your answers are saved as you go. Submit from the last question; the assessment submits automatically when the overall timer reaches zero.</p>
    </aside>
  </div>;
}
