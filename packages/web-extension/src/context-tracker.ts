import { trackContextTarget } from './context-target.js';

// Declared in the manifest for local dev hosts only, so the very first
// "Annotate this element" on a page already knows its target.
trackContextTarget();
