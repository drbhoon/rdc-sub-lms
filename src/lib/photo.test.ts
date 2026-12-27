import { describe, expect, it } from "vitest";
import { askedForClearer, decodePhotoDataUrl, mayChangePhoto, openWithoutPhoto, photoProblem, photoRequired } from "./photo";

describe("mayChangePhoto", () => {
  it("lets a person with no photo give one", () => {
    expect(mayChangePhoto({ exists: false, unlocked: false })).toBe(true);
  });
  it("locks the photo once it is saved", () => {
    expect(mayChangePhoto({ exists: true, unlocked: false })).toBe(false);
  });
  it("lets an administrator open it for one change", () => {
    expect(mayChangePhoto({ exists: true, unlocked: true })).toBe(true);
  });
});

describe("photoRequired", () => {
  it("sends a signed-in person without a photo to the photo page", () => {
    expect(photoRequired({ signedIn: true, viewingAs: false, hasPhoto: false })).toBe(true);
  });
  it("leaves alone someone who has a photo, nobody signed in, or an administrator looking at an account", () => {
    expect(photoRequired({ signedIn: true, viewingAs: false, hasPhoto: true })).toBe(false);
    expect(photoRequired({ signedIn: false, viewingAs: false, hasPhoto: false })).toBe(false);
    expect(photoRequired({ signedIn: true, viewingAs: true, hasPhoto: false })).toBe(false);
  });
  it("asks again when an administrator has opened the photo for a change, not otherwise", () => {
    expect(photoRequired({ signedIn: true, viewingAs: false, hasPhoto: true, unlocked: true })).toBe(true);
    expect(photoRequired({ signedIn: true, viewingAs: false, hasPhoto: true, unlocked: false })).toBe(false);
    expect(photoRequired({ signedIn: true, viewingAs: true, hasPhoto: true, unlocked: true })).toBe(false);
  });
});

describe("openWithoutPhoto", () => {
  it("keeps the photo page, its API and sign-in/out reachable", () => {
    for (const path of ["/photo", "/api/photo", "/api/photo/employee/abc", "/api/auth/from-portal", "/login", "/unauthorized"]) {
      expect(openWithoutPhoto(path), path).toBe(true);
    }
  });
  it("keeps everything else shut, including look-alike paths", () => {
    for (const path of ["/learn/courses", "/admin", "/photograph", "/api/photos", "/api/courses/1/certificate", "/", "", null, undefined]) {
      expect(openWithoutPhoto(path), String(path)).toBe(false);
    }
  });
});

describe("decodePhotoDataUrl", () => {
  const png = `data:image/png;base64,${Buffer.from("not really a png").toString("base64")}`;
  it("reads a JPEG, PNG or WebP data URL", () => {
    expect(decodePhotoDataUrl(png)?.toString()).toBe("not really a png");
    expect(decodePhotoDataUrl("data:image/jpeg;base64,QUJD")?.toString()).toBe("ABC");
    expect(decodePhotoDataUrl("data:image/webp;base64,QUJD")?.toString()).toBe("ABC");
  });
  it("refuses anything else", () => {
    for (const value of ["data:image/svg+xml;base64,QUJD", "data:text/html;base64,QUJD", "data:image/png;base64,", "https://x/y.png", "", null, 5, {}]) {
      expect(decodePhotoDataUrl(value), String(value)).toBeNull();
    }
  });
  it("refuses a picture that is too big", () => {
    const big = `data:image/png;base64,${Buffer.alloc(8_000_001).toString("base64")}`;
    expect(decodePhotoDataUrl(big)).toBeNull();
  });
});

describe("a photo that shows no clear face", () => {
  it("is explained to the person, whatever the service calls it", () => {
    expect(photoProblem(["no_face"])).toContain("cannot see your face");
    expect(photoProblem(["blurred", "not_facing"])).toMatch(/blurred.*straight/);
    expect(photoProblem(["something_new"])).toContain("Please take another");
  });
  it("is told apart from an administrator's own permission", () => {
    const now = new Date();
    expect(askedForClearer({ unlockedAt: now, unlockedById: null })).toBe(true);
    expect(askedForClearer({ unlockedAt: now, unlockedById: "admin" })).toBe(false);
    expect(askedForClearer({ unlockedAt: null, unlockedById: null })).toBe(false);
  });
});
