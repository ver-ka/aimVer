// Angular radius of the flick/sweep target, in degrees. Single source of
// truth shared by the renderer (LiteScene draws it at this size) and
// sensmath's performance scoring (Fitts's-law index of difficulty uses the
// diameter as target width) — the two must never drift apart.
export const TARGET_ANGULAR_RADIUS_DEG = 1.5;
