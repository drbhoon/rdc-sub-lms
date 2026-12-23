import { describe, expect, it } from "vitest";
import { planTeacherReminders, teacherReminderMessage, type ReminderCourse, type ReminderTeacher } from "./teacher-assessment-reminder";

const teachers = new Map<string, ReminderTeacher>([
  ["t1", { userId: "t1", name: "Meera", email: "meera@rdc.in" }],
  ["t2", { userId: "t2", name: "Anil", email: "anil@rdc.in" }],
]);

const learner = (name: string, over: Partial<ReminderCourse["learners"][number]> = {}) => ({ name, employeeCode: name.slice(0, 2).toUpperCase(), classroomTeacherUserId: null, assessed: false, ...over });
const course = (over: Partial<ReminderCourse>): ReminderCourse => ({ id: "c1", title: "RFTDP", learners: [], teacherUserIds: ["t1"], classroomOwnerIds: [], ...over });

describe("planTeacherReminders", () => {
  it("asks a classroom's own teacher about their own learners only", () => {
    const plan = planTeacherReminders([course({
      teacherUserIds: ["t1", "t2"], classroomOwnerIds: ["t1", "t2"],
      learners: [learner("Ravi", { classroomTeacherUserId: "t1" }), learner("Sita", { classroomTeacherUserId: "t2" })],
    })], teachers);
    expect(plan.targets.map((t) => [t.teacher.name, t.courses[0].learners.map((l) => l.name)])).toEqual([["Anil", ["Sita"]], ["Meera", ["Ravi"]]]);
  });

  it("leaves out a teacher who has assessed everyone", () => {
    const plan = planTeacherReminders([course({
      teacherUserIds: ["t1", "t2"], classroomOwnerIds: ["t1", "t2"],
      learners: [learner("Ravi", { classroomTeacherUserId: "t1", assessed: true }), learner("Sita", { classroomTeacherUserId: "t2" })],
    })], teachers);
    expect(plan.targets.map((t) => t.teacher.name)).toEqual(["Anil"]);
    expect(plan.learnersPending).toBe(1);
  });

  it("asks the teacher who runs no classroom about learners in none", () => {
    const plan = planTeacherReminders([course({ learners: [learner("Ravi"), learner("Sita")] })], teachers);
    expect(plan.targets).toHaveLength(1);
    expect(plan.targets[0].courses[0].learners).toHaveLength(2);
  });

  it("does not ask a teacher about a classroom that is not theirs", () => {
    // t1 owns a classroom; Ravi is in nobody's, so only t2 (who owns none) is asked.
    const plan = planTeacherReminders([course({ teacherUserIds: ["t1", "t2"], classroomOwnerIds: ["t1"], learners: [learner("Ravi")] })], teachers);
    expect(plan.targets.map((t) => t.teacher.name)).toEqual(["Anil"]);
  });

  it("reports learners nobody can assess instead of dropping them", () => {
    const plan = planTeacherReminders([course({ teacherUserIds: [], learners: [learner("Ravi"), learner("Sita")] })], teachers);
    expect(plan.targets).toEqual([]);
    expect(plan.unassigned).toEqual([{ courseId: "c1", title: "RFTDP", count: 2 }]);
  });

  it("gathers one teacher's courses into one e-mail", () => {
    const plan = planTeacherReminders([
      course({ id: "c1", title: "RFTDP", learners: [learner("Ravi")] }),
      course({ id: "c2", title: "Batching", learners: [learner("Sita"), learner("Tara")] }),
    ], teachers);
    expect(plan.targets).toHaveLength(1);
    expect(plan.targets[0].courses.map((c) => c.title)).toEqual(["RFTDP", "Batching"]);
  });
});

describe("teacherReminderMessage", () => {
  const target = { teacher: teachers.get("t1")!, courses: [{ id: "c1", title: "RFTDP <Batch 3>", learners: [{ name: "Ravi", employeeCode: "RA" }, { name: "Sita", employeeCode: "SI" }] }] };

  it("says how many are waiting and links to the assessment", () => {
    const message = teacherReminderMessage(target, "https://hr.rdcc.ai/lms/");
    expect(message.subject).toContain("2 learners");
    expect(message.text).toContain("Ravi (RA), Sita (SI)");
    expect(message.text).toContain("https://hr.rdcc.ai/lms/teacher/courses/c1#teacher-assessment");
  });

  it("escapes names and titles in the HTML", () => {
    expect(teacherReminderMessage(target, "https://x").html).toContain("RFTDP &lt;Batch 3&gt;");
  });

  it("lists a few names and counts the rest", () => {
    const many = { ...target, courses: [{ id: "c1", title: "RFTDP", learners: Array.from({ length: 20 }, (_, i) => ({ name: `L${i}`, employeeCode: `C${i}` })) }] };
    expect(teacherReminderMessage(many, "https://x").text).toContain("and 5 more");
  });
});
