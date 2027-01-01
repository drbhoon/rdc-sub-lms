import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";
import { db } from "@/lib/db";
import { kaushalTeamScope } from "@/lib/kaushal-standing";
import { logout } from "@/actions/auth";
import { currentUser, hasRole, needsPhoto } from "@/lib/session";
import { AppNav, type NavItem } from "@/components/app-nav";
import { withBase } from "@/lib/base-path";
import { stoppedAndWaiting } from "@/lib/assessment-attempts";
import { proctorConfigured } from "@/lib/proctor";
import { ViewOnlyGuard } from "@/components/view-only-guard";
import { Suspense } from "react";
import { AchievementWatch } from "@/components/achievement-watch";

// Bundled with the app rather than fetched from Google at build or run time.
const inter = localFont({ src: "./fonts/inter-latin-wght-normal.woff2", variable: "--font-inter", display: "swap", weight: "100 900" });

export const metadata: Metadata = {
  title: "RDC Learning",
  description: "Learning portal for RDC subsidiary companies",
  appleWebApp: { capable: true, title: "RDC Learning", statusBarStyle: "default" },
};

// Colours the phone's own status bar, and lets the page reach the screen's edges
// so the bottom tabs can sit above the home indicator.
export const viewport: Viewport = { themeColor: "#12233f", viewportFit: "cover" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const user = await currentUser();
  // Nothing but the photo page until the person has given their photo (lib/photo.ts).
  const photoFirst = Boolean(user && needsPhoto(user));
  const navItems: NavItem[] = [];
  if (user && hasRole(user, "ADMIN")) {
    // An Admin has no employee master (that is the Super Admin's); they get a page to assign courses instead.
    navItems.push(
      { href: "/admin", label: "Dashboard" },
      { href: "/admin/reports", label: "Reports" },
      hasRole(user, "SUPER_ADMIN") ? { href: "/admin/employees", label: "Employees" } : { href: "/admin/assign", label: "Assign courses" },
      { href: "/admin/courses", label: "Courses" },
      { href: "/admin/reminders", label: "One Click Reminder" },
    );
    // Employees asking to join a course; the number waiting is in the label.
    const waiting = await db.enrollmentRequest.count({ where: { status: "PENDING" } });
    navItems.push({ href: "/admin/enrolment-requests", label: waiting ? `Enrolment requests (${waiting})` : "Enrolment requests" });
    // Who did what in the last seven days: the Super Admin's own check on the other administrators.
    if (hasRole(user, "SUPER_ADMIN")) navItems.push({ href: "/admin/activity", label: "Activity history" }, { href: "/admin/gamification", label: "Points and badges" });
    navItems.push(
      { href: "/admin/kaushal-members", label: "Kaushal members", groupStart: true },
      { href: "/admin/kaushal-index", label: "Kaushal plant index" },
      { href: "/admin/kaushal", label: "Kaushal results" },
      { href: "/admin/kaushal-questions", label: "Kaushal questions" },
      // The monthly trainee reports, as sub-items of Assessments. More assessments will join them here.
      { href: "/admin/assessments/ops", label: "Operational Trainee Report", heading: "Assessments" },
      { href: "/admin/assessments/sales", label: "Sales Trainee Report" },
    );
    if (proctorConfigured()) {
      // Stopped tests waiting for a decision, counted in the label like the requests above.
      const stopped = await db.assessmentAttempt.count({ where: stoppedAndWaiting });
      navItems.push({ href: "/admin/proctoring", label: stopped ? `Proctoring (${stopped})` : "Proctoring" });
    }
  }
  // Everything from here to the reels is the person's own teaching and learning, set apart from the admin pages above.
  const ownStart = navItems.length;
  if (user && hasRole(user, "TEACHER")) navItems.push({ href: "/teacher/courses", label: "Teacher" });
  if (user && hasRole(user, "LEARNER")) {
    navItems.push({ href: "/learn/courses", label: "My courses" });
    // Someone the Kaushal scheme has reached: enrolled on a Kaushal course or sent a Kaushal e-mail.
    if (user.employeeId) {
      const inKaushal = await db.enrollment.count({ where: { employeeId: user.employeeId, isTeacherPreview: false, course: { kaushalType: { not: null } } } })
        || await db.kaushalMailLog.count({ where: { employeeId: user.employeeId } });
      if (inKaushal) navItems.push({ href: "/learn/kaushal", label: "My Kaushal" });
      // A Plant Manager, the PM's reporting manager and the Business Head above: the Kaushal members of their plants.
      if ((await kaushalTeamScope(user.employee?.employeeCode)).size) navItems.push({ href: "/learn/kaushal-team", label: "Kaushal: my plants" });
    }
    if (user.employeeId) navItems.push({ href: "/learn/request", label: "Request a course" }, { href: "/learn/achievements", label: "My points and badges" }, { href: "/learn/leaderboard", label: "Leaderboard" });
  }
  // The face proctored tests compare against; the page also leads a manager to the photos they approve.
  if (user?.employee && proctorConfigured()) navItems.push({ href: "/learn/test-photo", label: "Test photo" });
  if (ownStart > 0 && navItems[ownStart]) navItems[ownStart] = { ...navItems[ownStart], groupStart: true };
  // The reels items sit together at the bottom of the list: watch (everyone who signs in), upload (with an employee
  // record) and, for an administrator, review. The reels report is one of the Reports.
  const reelItems: NavItem[] = [];
  if (user) reelItems.push({ href: "/learn/reels", label: "Reels" });
  if (user?.employee) reelItems.push({ href: "/learn/send-reel", label: "Upload reels" });
  if (user && hasRole(user, "ADMIN")) reelItems.push({ href: "/admin/reels", label: "Reel review" });
  if (reelItems.length) reelItems[0] = { ...reelItems[0], groupStart: true };
  navItems.push(...reelItems);
  // An administrator looking at a learner's account has no Sign out (nothing can be posted in that mode); they stop viewing instead.
  const stopUrl = withBase("/api/view-as/stop");
  const signOut = user?.viewingAs
    ? <a className="signout" href={stopUrl}>Stop viewing</a>
    : <form action={logout}><button type="submit" className="signout">Sign out</button></form>;
  return <html lang="en" className={inter.variable}><body><div className={`shell${user && !photoFirst ? " has-nav" : ""}${user?.viewingAs ? " view-only" : ""}`}>
    {user && !photoFirst && <AppNav items={navItems} name={user.employee?.name ?? user.email} email={user.email} signOut={signOut} photoUrl={user.photo ? withBase(`/api/photo?v=${user.photo.updatedAt.getTime()}`) : undefined} />}
    {user && photoFirst && <header className="photo-bar"><strong>RDC Learning</strong>{signOut}</header>}
    <div className="app-main">
      {user?.viewingAs && <ViewOnlyGuard />}
      {user?.viewingAs && <div className="view-as-banner" role="status">
        <span><strong>Viewing as {user.employee?.name ?? user.email}{user.employee ? ` (${user.employee.employeeCode})` : ""}</strong> — you see what this learner sees. It is view-only: nothing you do here is saved or counted.</span>
        <a className="button" href={stopUrl}>Stop viewing</a>
      </div>}
      {children}
      {user?.employeeId && !photoFirst && <Suspense fallback={null}><AchievementWatch employeeId={user.employeeId} viewingAs={Boolean(user.viewingAs)} /></Suspense>}
    </div>
  </div></body></html>;
}
