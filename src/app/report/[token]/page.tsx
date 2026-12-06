import Image from "next/image";
import { TraineeReportUpload } from "@/components/trainee-report-upload";
import { withBase } from "@/lib/base-path";

export const metadata = { title: "Monthly report - RDC Learning" };

/** A trainee's own upload link. No sign-in: the link itself is the key. */
export default async function TraineeReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <main className="tr-public"><div className="tr-public-inner">
    <div className="tr-public-logo"><Image src={withBase("/brand/rdc-logo.jpeg")} alt="RDC" width={110} height={67} priority /></div>
    <TraineeReportUpload token={token} />
    <p className="muted" style={{ textAlign: "center", fontSize: ".8rem" }}>RDC Concrete (India) Ltd</p>
  </div></main>;
}
