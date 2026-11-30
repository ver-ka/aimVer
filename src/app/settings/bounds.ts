/** Accepted ranges for every numeric setting. Values outside them are never saved. */
export const DPI_MIN = 50;
export const DPI_MAX = 100000;
export const CM360_MIN = 0.5;
export const CM360_MAX = 500;
/** Field of view range when no game is selected. */
export const FREE_FOV_MIN = 30;
export const FREE_FOV_MAX = 170;
export const CROSSHAIR_SIZE_MIN = 0;
export const CROSSHAIR_SIZE_MAX = 50;
export const UNIT_MIN = 0;
export const UNIT_MAX = 1;
export const VOLUME_MIN = 0;
export const VOLUME_MAX = 1;

export const inRange = (n: number, min: number, max: number): boolean => Number.isFinite(n) && n >= min && n <= max;
