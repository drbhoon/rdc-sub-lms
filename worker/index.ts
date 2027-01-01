import { PrismaClient, LessonType, ProcessingStatus } from "@prisma/client";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { generateStudyPack } from "../src/lib/ai-study-pack";
import { submitExpiredFinals } from "../src/lib/assessment-attempts";
import { pruneActivityLog } from "../src/lib/activity-prune";
import { audit } from "../src/lib/audit";
import { courseTextWithOcr } from "../src/lib/course-text";
import { createDailyJob, scheduledTime } from "../src/lib/daily-schedule";
import { env } from "../src/lib/env";
import { runKaushalTick } from "../src/lib/kaushal-attempts";
import { runKaushalAutomation } from "../src/lib/kaushal-automation";
import { runReportTick } from "../src/lib/trainee-report-engine";
import { masterConfigured } from "../src/lib/master";
import { syncEmployeesFromMaster } from "../src/lib/master-sync";
import { runCourseReminders } from "../src/lib/reminder-run";
import { deliverPendingReelStars } from "../src/lib/reel-star-sender";
import { unpackScormZip } from "../src/lib/scorm-package";
import { storage } from "../src/lib/storage";

const db = new PrismaClient();
const run = promisify(execFile);
let stopping = false;
let wakeIdle: (() => void) | undefined;

function requestStop(signal: NodeJS.Signals) {
  if (!stopping) console.log(`RDC LMS worker received ${signal}; stopping after current task.`);
  stopping = true;
  wakeIdle?.();
}

process.once("SIGTERM", requestStop);
process.once("SIGINT", requestStop);

// Set while a file is being processed. It aborts when the file has taken too long, which also stops
// the program (LibreOffice, tesseract...) it is waiting for.
let jobSignal: AbortSignal | undefined;

async function command(name: string, args: string[]) {
  return run(name, args, { timeout: 10 * 60_000, maxBuffer: 20 * 1024 * 1024, signal: jobSignal });
}

function numberedPngs(files: string[], prefix: string) {
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escapedPrefix}-\\d+\\.png$`);
  return files
    .filter((name) => pattern.test(name))
    .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]));
}

async function ocrDocument(pdf: string, temp: string) {
  const prefixName = "ocr-page";
  const prefix = path.join(temp, prefixName);
  await command("pdftoppm", ["-png", "-gray", "-r", "220", pdf, prefix]);
  const files = numberedPngs(await readdir(temp), prefixName);
  if (!files.length) throw new Error("OCR could not render any document pages");

  console.log(`[worker] OCR: ${files.length} pages to read`);
  const pageText: string[] = [];
  for (const [index, file] of files.entries()) {
    jobSignal?.throwIfAborted();
    if (index > 0 && index % 10 === 0) console.log(`[worker] OCR: ${index} of ${files.length} pages read`);
    const { stdout } = await command("tesseract", [
      path.join(temp, file),
      "stdout",
      "-l",
      "eng",
      "--oem",
      "1",
      "--psm",
      "11",
    ]);
    pageText.push(stdout);
  }
  return pageText.join("\n");
}

async function processDocument(content: Awaited<ReturnType<typeof nextContent>>, temp: string) {
  if (!content) return;
  const extension = path.extname(content.originalName).toLowerCase();
  const input = path.join(temp, `input${extension}`);
  await writeFile(input, await storage.get(content.storedKey));
  let pdf = input;
  if (content.type === "PRESENTATION") {
    await command("libreoffice", ["--headless", "--convert-to", "pdf", "--outdir", temp, input]);
    pdf = path.join(temp, "input.pdf");
  }
  const prefix = path.join(temp, "page");
  const { stdout } = await command("pdftotext", [pdf, "-"]);
  // Reference material for the AI is only read, never shown, so its pages are not rendered or stored.
  const keys: string[] = [];
  if (!content.aiOnly) {
    await command("pdftoppm", ["-png", "-r", "120", pdf, prefix]);
    for (const file of numberedPngs(await readdir(temp), "page")) {
      const key = `generated/${content.id}/${file}`;
      await storage.put(key, await readFile(path.join(temp, file)));
      keys.push(key);
    }
    if (!keys.length) throw new Error("No pages were produced from the document");
  }
  const sourceText = await courseTextWithOcr(stdout, async () => {
    console.log(`[worker] No selectable text in ${content.originalName}; running OCR.`);
    return ocrDocument(pdf, temp);
  });
  if (sourceText.usedOcr) console.log(`[worker] OCR extracted ${sourceText.text.length} characters from ${content.originalName}.`);
  const studyPack = await generateStudyPack(sourceText.text, {
    model: process.env.OPENAI_MODEL ?? "gpt-5.4-mini",
    maxOutputTokens: Math.min(3000, Math.max(1200, content.course.aiTokenLimit)),
  });
  await db.courseContent.update({
    where: { id: content.id },
    data: {
      extractedText: sourceText.text,
      summary: studyPack.summary,
      keyPoints: studyPack.keyPoints,
      glossary: studyPack.glossary,
      quizQuestions: studyPack.quizQuestions,
      aiModel: process.env.OPENAI_MODEL ?? "gpt-5.4-mini",
      aiGeneratedAt: new Date(),
    },
  });
  if (content.aiOnly) return;
  await db.lesson.upsert({
    where: { courseContentId_order: { courseContentId: content.id, order: 1 } },
    update: { title: content.originalName.replace(/\.[^.]+$/, ""), type: LessonType.DOCUMENT, pageAssetKeys: keys, pageCount: keys.length },
    create: { courseContentId: content.id, title: content.originalName.replace(/\.[^.]+$/, ""), type: LessonType.DOCUMENT, order: 1, pageAssetKeys: keys, pageCount: keys.length },
  });
}

async function processVideo(content: NonNullable<Awaited<ReturnType<typeof nextContent>>>, temp: string) {
  const input = path.join(temp, "input.mp4");
  await writeFile(input, await storage.get(content.storedKey));
  const { stdout } = await command("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", input]);
  const durationSeconds = Math.max(1, Math.floor(Number(stdout.trim())));
  if (!Number.isFinite(durationSeconds)) throw new Error("Video duration could not be determined");
  await db.lesson.upsert({
    where: { courseContentId_order: { courseContentId: content.id, order: 1 } },
    update: { title: content.originalName.replace(/\.[^.]+$/, ""), type: LessonType.VIDEO, durationSeconds, requiredWatchPercent: content.course.requiredVideoPercent },
    create: { courseContentId: content.id, title: content.originalName.replace(/\.[^.]+$/, ""), type: LessonType.VIDEO, order: 1, durationSeconds, requiredWatchPercent: content.course.requiredVideoPercent },
  });
}

/**
 * A SCORM package: check it, unpack it into storage, and make its one lesson.
 * The unpacked folder is what learners are served from; the uploaded zip is
 * then no longer needed, and is removed to save the space.
 */
async function processScorm(content: NonNullable<Awaited<ReturnType<typeof nextContent>>>, temp: string) {
  const zipPath = path.join(temp, "package.zip");
  // Streamed to the temp folder: a package may be 600 MB, too much to hold in memory twice.
  await pipeline(Readable.fromWeb(storage.stream(content.storedKey) as never), createWriteStream(zipPath));
  const folder = `scorm/${content.id}`;
  await storage.deleteTree(folder); // a retry starts clean
  const result = await unpackScormZip(zipPath, folder, storage);
  const { manifest } = result;
  await db.courseContent.update({
    where: { id: content.id },
    data: {
      originalName: manifest.title,
      summary: `SCORM ${manifest.version} package, ${result.files} files${result.unwrapped ? " (the package inside the vendor's delivery zip was used)" : ""}.`,
    },
  });
  await db.lesson.upsert({
    where: { courseContentId_order: { courseContentId: content.id, order: 1 } },
    update: { title: manifest.title, type: LessonType.SCORM, externalRef: folder, keyPoints: { scormVersion: manifest.version, launchPath: manifest.launchPath, masteryScore: manifest.masteryScore } },
    create: { courseContentId: content.id, title: manifest.title, type: LessonType.SCORM, order: 1, externalRef: folder, keyPoints: { scormVersion: manifest.version, launchPath: manifest.launchPath, masteryScore: manifest.masteryScore } },
  });
  await storage.delete(content.storedKey);
}

async function nextContent() {
  const job = await db.processingJob.findFirst({ where: { status: ProcessingStatus.QUEUED }, orderBy: { createdAt: "asc" }, include: { content: { include: { course: true } } } });
  if (!job) return null;
  const claimed = await db.processingJob.updateMany({ where: { id: job.id, status: ProcessingStatus.QUEUED }, data: { status: ProcessingStatus.PROCESSING, lockedAt: new Date(), attempts: { increment: 1 } } });
  if (!claimed.count) return null;
  await db.courseContent.update({ where: { id: job.contentId }, data: { processingStatus: ProcessingStatus.PROCESSING } });
  if (!job.content.aiOnly && job.content.course.status !== "PUBLISHED") await db.course.update({ where: { id: job.content.courseId }, data: { status: "AI_PROCESSING" } });
  return { ...job.content, jobId: job.id };
}

/**
 * This is the only worker, so a job still marked "processing" when it starts was cut off: the
 * container was rebuilt or restarted, or ran out of memory, in the middle of it. Nobody else will
 * ever finish it, and it would sit there for ever. Put it back in the queue, or, if it has already
 * been tried three times (what "Retry" allows), mark it failed so the admin can see and retry it.
 */
async function recoverInterruptedJobs() {
  const stuck = await db.processingJob.findMany({ where: { status: ProcessingStatus.PROCESSING }, select: { id: true, contentId: true, attempts: true } });
  for (const job of stuck) {
    const giveUp = job.attempts >= 3;
    const error = "Processing was interrupted (the server restarted) and has been tried too many times. Use Retry or upload the file again.";
    await db.$transaction([
      db.processingJob.update({ where: { id: job.id }, data: giveUp ? { status: ProcessingStatus.FAILED, error } : { status: ProcessingStatus.QUEUED, lockedAt: null } }),
      db.courseContent.update({ where: { id: job.contentId }, data: giveUp ? { processingStatus: ProcessingStatus.FAILED, processingError: error } : { processingStatus: ProcessingStatus.QUEUED } }),
    ]);
    console.log(`[worker] job ${job.id} was interrupted by a restart; ${giveUp ? "marked failed" : "queued again"}.`);
  }
}

async function processOne() {
  const content = await nextContent();
  if (!content) return false;
  const startedAt = Date.now();
  console.log(`[worker] processing ${content.type} "${content.originalName}" (job ${content.jobId})`);
  const temp = await mkdtemp(path.join(os.tmpdir(), "rdc-lms-"));
  // One file must not hold up everything behind it: past the limit it is stopped and marked failed,
  // and the admin can retry it or upload a lighter file.
  const limitMinutes = env.JOB_TIMEOUT_MINUTES;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limitMinutes * 60_000);
  jobSignal = controller.signal;
  const tooLong = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error(
    `Processing took longer than ${limitMinutes} minutes and was stopped. A long scanned document (pages that are pictures, with no selectable text) is the usual cause: upload a searchable PDF, or split it into smaller files.`,
  ))));
  tooLong.catch(() => undefined);
  try {
    const work = content.type === "VIDEO" ? processVideo(content, temp)
      : content.type === "SCORM" ? processScorm(content, temp)
      : processDocument(content, temp);
    work.catch(() => undefined); // if the limit wins, what it does afterwards is of no interest
    await Promise.race([work, tooLong]);
    // Reference material for the AI is approved as it is read: there is nothing for a teacher to review
    // and nothing for learners to see, so the course is left exactly as it was.
    await db.$transaction([
      db.courseContent.update({ where: { id: content.id }, data: { processingStatus: ProcessingStatus.COMPLETED, processingError: null, ...(content.aiOnly ? { approvedAt: new Date() } : {}) } }),
      db.processingJob.update({ where: { id: content.jobId }, data: { status: ProcessingStatus.COMPLETED, error: null } }),
      ...(content.aiOnly ? [] : [db.course.update({ where: { id: content.courseId }, data: { status: content.course.status === "PUBLISHED" ? "PUBLISHED" : "PENDING_TEACHER_APPROVAL", hasPendingChanges: true } })]),
    ]);
    console.log(`[worker] done with "${content.originalName}" in ${Math.round((Date.now() - startedAt) / 1000)}s`);
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 1000) : "Unknown processing error";
    console.error(`[worker] FAILED "${content.originalName}" after ${Math.round((Date.now() - startedAt) / 1000)}s: ${message}`);
    await db.$transaction([
      db.courseContent.update({ where: { id: content.id }, data: { processingStatus: ProcessingStatus.FAILED, processingError: message } }),
      db.processingJob.update({ where: { id: content.jobId }, data: { status: ProcessingStatus.FAILED, error: message } }),
    ]);
  } finally {
    clearTimeout(timer);
    jobSignal = undefined;
    await rm(temp, { recursive: true, force: true });
  }
  return true;
}

/**
 * The day's two scheduled jobs: bring the employee list in line with the
 * master, then (hours later) send the course reminders. Both are idempotent,
 * so a restart that repeats one is harmless.
 */
function startDailyJobs() {
  const onTestBed = Boolean(env.RAILWAY_ENVIRONMENT);
  const jobs: ReturnType<typeof createDailyJob>[] = [];

  // Off unless MASTER_SYNC_TIME_IST names a time: admins run "Sync Employee Data with Master" when they need it.
  const syncAt = scheduledTime(env.MASTER_SYNC_TIME_IST, "off", onTestBed);
  if (syncAt && masterConfigured()) {
    jobs.push(createDailyJob({
      name: "employee master sync",
      at: syncAt,
      run: async () => {
        const result = await syncEmployeesFromMaster([]);
        console.log(`[schedule] employee master sync: ${result.summary}`);
        await audit(null, "EMPLOYEES_SYNCED_FROM_MASTER", "Employee", undefined, {
          created: result.created,
          updated: result.updated,
          emailsChanged: result.emailsChanged,
          received: result.received,
          skippedNoEmail: result.skippedNoEmail,
          duplicateEmails: result.duplicateEmails,
          conflicts: result.conflicts,
          failedChunks: result.failedChunks,
        });
      },
    }));
  }

  const remindAt = scheduledTime(env.REMINDER_TIME_IST, "09:00", onTestBed);
  if (remindAt) {
    jobs.push(createDailyJob({
      name: "course reminders",
      at: remindAt,
      run: async () => {
        const result = await runCourseReminders();
        console.log(`[schedule] course reminders: ${result.sent} sent, ${result.skippedAlreadySent} already sent today, ${result.considered} considered (links use ${env.APP_URL})`);
      },
    }));
  }

  // Kaushal: enrolment, retakes and (Mondays) each member's score e-mail. Does nothing until a Super Admin switches it on.
  const kaushalAt = scheduledTime(process.env.KAUSHAL_TIME_IST, "08:00", onTestBed);
  if (kaushalAt) {
    jobs.push(createDailyJob({
      name: "kaushal automation",
      at: kaushalAt,
      run: async () => {
        const result = await runKaushalAutomation();
        console.log(result
          ? `[schedule] kaushal: ${result.members} members, ${result.enrolled} enrolled, ${result.retakes} retakes opened, ${result.weekly} weekly e-mails${result.stoppedAtCap ? " (stopped at the day's mail cap; the rest tomorrow)" : ""}`
          : "[schedule] kaushal: switched off");
      },
    }));
  }

  // The Activity History keeps seven days; anything older goes, so the table stays small.
  const pruneAt = scheduledTime(process.env.ACTIVITY_PRUNE_TIME_IST, "03:30", onTestBed);
  if (pruneAt) {
    jobs.push(createDailyJob({
      name: "activity history clean-up",
      at: pruneAt,
      run: async () => {
        const removed = await pruneActivityLog();
        console.log(`[schedule] activity history: ${removed} entr${removed === 1 ? "y" : "ies"} older than 7 days deleted`);
      },
    }));
  }

  const pad = (value: number) => String(value).padStart(2, "0");
  const describe = (at: typeof syncAt) => at ? `${pad(at.hour)}:${pad(at.minute)} IST` : "off";
  console.log(`[schedule] employee master sync ${syncAt && !masterConfigured() ? "off (no master configured)" : describe(syncAt)}; course reminders ${describe(remindAt)}; kaushal ${describe(kaushalAt)}; activity history clean-up ${describe(pruneAt)}`);
  if (!jobs.length) return () => undefined;

  let ticking = false;
  const tick = async () => {
    if (ticking || stopping) return;
    ticking = true;
    try { for (const job of jobs) await job.tick(); } finally { ticking = false; }
  };
  const first = setTimeout(() => void tick(), 15_000);
  const timer = setInterval(() => void tick(), 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

/**
 * Prerna Stars earned from staff reels are sent to the Rewards app as soon as they are earned; this sends any that
 * did not get through (Rewards restarting, or not yet knowing a new joiner) every few minutes until they do.
 */
function startReelStarDelivery() {
  const run = async () => {
    try {
      const result = await deliverPendingReelStars();
      if (result.sent || result.failed) console.log(`[reel-stars] ${result.sent} sent, ${result.waiting} waiting, ${result.failed} gave up`);
    } catch (error) { console.error("[reel-stars] could not send:", error instanceof Error ? error.message : error); }
  };
  const first = setTimeout(() => void run(), 30_000);
  const timer = setInterval(() => void run(), 5 * 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

/** A final whose time ran out before the browser could send it is submitted from the answers saved as it went. */
function startExpiredFinals() {
  const run = async () => {
    try {
      const submitted = await submitExpiredFinals();
      if (submitted) console.log(`[finals] ${submitted} expired final attempt(s) submitted from their saved answers`);
    } catch (error) { console.error("[finals] could not submit expired attempts:", error instanceof Error ? error.message : error); }
  };
  const first = setTimeout(() => void run(), 45_000);
  const timer = setInterval(() => void run(), 2 * 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

/**
 * Monthly trainee reports: evaluate a cycle once its last date has passed, score late uploads, and send the reminders that go out two days before a date.
 * The web app does the same work when HR presses a button; a cycle or report is claimed in the database, so the two never do it twice.
 */
function startReportTick() {
  const run = async () => {
    try {
      const done = await runReportTick();
      if (done.evaluated || done.late || done.traineeReminders || done.supervisorReminders) {
        console.log(`[trainee-reports] cycles evaluated ${done.evaluated}, late reports ${done.late}, trainee reminders ${done.traineeReminders}, supervisor reminders ${done.supervisorReminders}`);
      }
    } catch (error) { console.error("[trainee-reports] tick failed:", error instanceof Error ? error.message : error); }
  };
  const first = setTimeout(() => void run(), 30_000);
  const timer = setInterval(() => void run(), 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

/** Kaushal: score Set B answers that were queued (a restart can leave some), and close sittings whose time ran out with no browser left to send them. */
function startKaushalTick() {
  const run = async () => {
    try {
      const { scored, closed } = await runKaushalTick();
      if (scored || closed) console.log(`[kaushal] scored ${scored} Set B, closed ${closed} sitting(s) from their saved answers`);
    } catch (error) { console.error("[kaushal] tick failed:", error instanceof Error ? error.message : error); }
  };
  const first = setTimeout(() => void run(), 20_000);
  const timer = setInterval(() => void run(), 60_000);
  return () => { clearTimeout(first); clearInterval(timer); };
}

async function main() {
  console.log("RDC LMS worker started");
  const stopDailyJobs = startDailyJobs();
  const stopReelStars = startReelStarDelivery();
  const stopExpiredFinals = startExpiredFinals();
  const stopKaushal = startKaushalTick();
  const stopReports = startReportTick();
  try { await recoverInterruptedJobs(); } catch (error) { console.error("[worker] could not check for interrupted jobs:", error); }
  while (!stopping) {
    // One bad moment (the database restarting, a dropped connection) must not end the loop: the
    // worker would stop for good while the web app carried on, and every upload would wait in the queue.
    let worked = false;
    try { worked = await processOne(); } catch (error) {
      console.error("[worker] loop error, trying again shortly:", error);
      await new Promise((resolve) => setTimeout(resolve, 5000));
      continue;
    }
    if (!worked) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 5000);
        wakeIdle = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      wakeIdle = undefined;
    }
  }
  stopDailyJobs();
  stopReelStars();
  stopExpiredFinals();
  stopKaushal();
  stopReports();
  console.log("RDC LMS worker stopped");
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
