import { redirect } from "next/navigation";

/** Assessments is a menu; the monthly reports are its first entries. */
export default function AssessmentsPage() {
  redirect("/admin/assessments/ops");
}
