import { redirect } from "next/navigation";
import { PhotoEditor } from "@/components/photo-editor";
import { mayChangePhoto } from "@/lib/photo";
import { requireUser } from "@/lib/session";

/**
 * Everybody gives one photo the first time they use LMS (Dr Bhoon, 2026-12-18),
 * and nothing else opens until they have. Once saved it is locked; an
 * administrator can open it for one change, which brings the person back here.
 */
export default async function PhotoPage() {
  const user = await requireUser({ photoOptional: true });
  const exists = Boolean(user.photo);
  // Looking at somebody's account, or a locked photo: nothing to do here.
  if (user.viewingAs || !mayChangePhoto({ exists, unlocked: Boolean(user.photo?.unlockedAt) })) redirect("/dashboard");

  return <main className="container photo-page">
    <section className="card">
      <h1>{exists ? "Change your photo" : "Please add your photo"}</h1>
      <p className="muted">
        {exists
          ? "An administrator has allowed you to change your photo. Choose a new one and save it; it will be locked again afterwards."
          : "Your photo is needed once, before you start. Face the camera in good light. After you save it, only an administrator can allow a change."}
      </p>
      <PhotoEditor existing={exists} stamp={user.photo ? 1 : 0} />
    </section>
  </main>;
}
