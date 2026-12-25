"use client";

import { createContext } from "react";

/**
 * Seconds a test was kept behind the proctoring steps (consent, camera, selfie) after its page was made. The time
 * left is worked out when the page is made and the final's real clock does not stop for those steps, so the player
 * takes this off before it starts counting. 0 for a test that is not proctored.
 */
export const HeldSeconds = createContext(0);

/** Sent by the player on the window once the answers are in, so the camera goes off at once. */
export const TEST_SUBMITTED = "lms:test-submitted";
