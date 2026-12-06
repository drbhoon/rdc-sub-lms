import Image from "next/image";
import { TraineeReportReview } from "@/components/trainee-report-review";
import { withBase } from "@/lib/base-path";

export const metadata = { title: "Trainee reports - RDC Learning" };

/** A supervisor's link: every trainee they supervise this month. No sign-in: the link itself is the key. */
export default async function SupervisorReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <main className="tr-public"><div className="tr-public-inner wide">
    <div className="tr-public-logo"><Image src={withBase("/brand/rdc-logo.jpeg")} alt="RDC" width={110} height={67} priority /></div>
    <TraineeReportReview token={token} />
    <p className="muted" style={{ textAlign: "center", fontSize: ".8rem" }}>RDC Concrete (India) Ltd</p>
  </div></main>;
}
