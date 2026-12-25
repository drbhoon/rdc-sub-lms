import { describe, expect, it } from "vitest";
import { requestDeclinedMessage, requestReceivedMessage } from "./enrollment-request-email";

describe("enrolment request e-mails", () => {
  it("tells an administrator who asked for what, with the approval page", () => {
    const message = requestReceivedMessage({ adminName: "Asha", employeeName: "Ravi <K>", employeeCode: "E1", courseTitle: "Negotiation Skills", reason: "New in sales" }, "https://hr.rdcc.ai/lms/");
    expect(message.subject).toContain("Negotiation Skills");
    expect(message.text).toContain("https://hr.rdcc.ai/lms/admin/enrolment-requests");
    expect(message.text).toContain("Their reason: New in sales");
    expect(message.html).toContain("Ravi &lt;K&gt;");
    expect(message.html).not.toContain("<K>");
  });

  it("leaves out the reason line when there is none", () => {
    const message = requestReceivedMessage({ adminName: "Asha", employeeName: "Ravi", employeeCode: "E1", courseTitle: "C", reason: null }, "https://x");
    expect(message.text).not.toContain("reason");
  });

  it("tells the employee a request was declined, with the note", () => {
    const message = requestDeclinedMessage({ employeeName: "Ravi", courseTitle: "Negotiation Skills", note: "Next batch in March" }, "https://hr.rdcc.ai/lms");
    expect(message.text).toContain("not approved");
    expect(message.text).toContain("Next batch in March");
    expect(message.text).toContain("https://hr.rdcc.ai/lms/learn/request");
  });
});
