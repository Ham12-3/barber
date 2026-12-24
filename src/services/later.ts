/**
 * Runs work after the reply has gone. Pages pass Next's after(), and tests
 * collect the work and wait for it. Work must handle its own failures.
 */
export type Later = (work: () => Promise<void>) => void;
